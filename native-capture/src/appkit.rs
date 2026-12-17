//! The capture in a `WKWebView`, on the main thread. Its steps chain through WebKit's completion handlers, which run on
//! the main thread, so a shell makes one hop to the main thread and waits on one answer.

use crate::{shot, CaptureError, Region, Shot, PICTURE_MAX_BYTES};
use block2::RcBlock;
use objc2::{rc::Retained, runtime::AnyObject, AnyThread, MainThreadMarker, Message};
use objc2_app_kit::{
    NSAppearanceCustomization, NSBitmapImageFileType, NSBitmapImageRep, NSColor, NSImage,
    NSImageScaling, NSImageView, NSWindowOrderingMode,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::{
    CGBitmapContextCreate, CGBitmapContextCreateImage, CGColor, CGContext, CGImage,
    CGImageAlphaInfo,
};
use objc2_foundation::{NSDictionary, NSError, NSNumber, NSString};
use objc2_web_kit::{WKContentWorld, WKSnapshotConfiguration, WKWebView};
use std::cell::Cell;

const HIDE: &str = "const state = window.__windowShellCapture ??= {depth: 0, hidden: []};\
    if (state.depth++ === 0) state.hidden = [...document.querySelectorAll('[data-window-shell-capture=\"exclude\"]')]\
      .map(element => {\
        const saved = [element, element.style.getPropertyValue('opacity'), element.style.getPropertyPriority('opacity')];\
        element.style.setProperty('opacity', '0', 'important');\
        return saved;\
      });";
const RESTORE: &str = "const state = window.__windowShellCapture;\
    if (state && state.depth > 0 && --state.depth === 0) {\
      for (const [element, value, priority] of state.hidden)\
        value ? element.style.setProperty('opacity', value, priority) : element.style.removeProperty('opacity');\
      state.hidden = [];\
    }";

type Answer = Box<dyn FnOnce(Result<Vec<u8>, CaptureError>)>;

/// Takes a PNG of `region` of `webview`'s viewport and gives it, or why there is none, to `done` once the excluded
/// elements are drawn again and the cover is gone. `done` is called exactly once, on the main thread; when WebKit ends
/// a step without answering, as when the webview's window closes, the excluded elements are shown again, the cover is
/// removed and `done` receives [`CaptureError::Failed`].
pub fn capture(
    main: MainThreadMarker,
    webview: &WKWebView,
    region: Region,
    done: impl FnOnce(Result<Vec<u8>, CaptureError>) + 'static,
) {
    let capture = Capture {
        main,
        webview: webview.retain(),
        cover: None,
        hidden: false,
        done: Some(Box::new(done)),
    };
    let Some(window) = webview.window() else {
        return capture.answer(Err(CaptureError::Failed(
            "the webview is not in a window".into(),
        )));
    };
    let zoom = unsafe { webview.pageZoom() };
    let bounds = webview.bounds();
    let viewport = (bounds.size.width / zoom, bounds.size.height / zoom);
    match shot(&region, viewport, zoom, window.backingScaleFactor()) {
        Some(planned) => capture.cover(planned),
        None => capture.answer(Err(CaptureError::RegionNotVisible)),
    }
}

/// A capture under way. Dropped before it answers, it shows the excluded elements, removes the cover and answers a
/// failure, so that no step WebKit abandons leaves the page covered or its elements hidden.
struct Capture {
    main: MainThreadMarker,
    webview: Retained<WKWebView>,
    cover: Option<Retained<NSImageView>>,
    hidden: bool,
    done: Option<Answer>,
}

impl Capture {
    /// Lays a frozen picture of the webview, as it is drawn now, over it.
    fn cover(self, planned: Shot) {
        let webview = self.webview.clone();
        snapshot(&webview, self.main, None, None, false, move |image| {
            let mut capture = self;
            let image = match image {
                Ok(image) => image,
                Err(reason) => return capture.answer(Err(CaptureError::Failed(reason))),
            };
            let Some(superview) = (unsafe { capture.webview.superview() }) else {
                return capture.answer(Err(CaptureError::Failed(
                    "the webview is in no view".into(),
                )));
            };
            let view = NSImageView::imageViewWithImage(image, capture.main);
            view.setFrame(capture.webview.frame());
            view.setImageScaling(NSImageScaling::ScaleAxesIndependently);
            superview.addSubview_positioned_relativeTo(
                &view,
                NSWindowOrderingMode::Above,
                Some(&capture.webview),
            );
            capture.cover = Some(view);
            capture.picture(planned);
        });
    }

    /// Hides the excluded elements and takes the picture once WebKit has drawn the page without them.
    fn picture(mut self, planned: Shot) {
        self.hidden = true;
        let webview = self.webview.clone();
        script(&webview, self.main, HIDE, move |hidden| {
            if let Err(reason) = hidden {
                return self.uncover(Err(CaptureError::Failed(reason)));
            }
            let rect = CGRect::new(
                CGPoint::new(planned.x, planned.y),
                CGSize::new(planned.width, planned.height),
            );
            let background = window_background(&self.webview);
            let webview = self.webview.clone();
            snapshot(
                &webview,
                self.main,
                Some(rect),
                Some(planned.drawn_width),
                true,
                move |image| {
                    let picture = image
                        .and_then(|image| opaque_png(image, &background))
                        .map_err(CaptureError::Failed);
                    self.uncover(picture.and_then(|png| {
                        match png.len() as u64 > PICTURE_MAX_BYTES {
                            true => Err(CaptureError::PictureTooLarge),
                            false => Ok(png),
                        }
                    }));
                },
            );
        });
    }

    /// Shows the excluded elements again, waits until WebKit has drawn them, removes the cover and answers.
    fn uncover(mut self, outcome: Result<Vec<u8>, CaptureError>) {
        self.hidden = false;
        let webview = self.webview.clone();
        script(&webview, self.main, RESTORE, move |restored| {
            let outcome = match (outcome, restored) {
                (Ok(_), Err(reason)) => Err(CaptureError::Failed(format!(
                    "the excluded elements were not shown again: {reason}"
                ))),
                (outcome, _) => outcome,
            };
            let pixel = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(1.0, 1.0));
            let webview = self.webview.clone();
            snapshot(&webview, self.main, Some(pixel), None, true, move |_| {
                self.answer(outcome)
            });
        });
    }

    fn answer(mut self, outcome: Result<Vec<u8>, CaptureError>) {
        if let Some(cover) = self.cover.take() {
            cover.removeFromSuperview();
        }
        if let Some(done) = self.done.take() {
            done(outcome);
        }
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        if self.hidden {
            script(&self.webview, self.main, RESTORE, |_| {});
        }
        if let Some(cover) = self.cover.take() {
            cover.removeFromSuperview();
        }
        if let Some(done) = self.done.take() {
            done(Err(CaptureError::Failed(
                "WebKit ended the capture without an answer".into(),
            )));
        }
    }
}

/// WebKit's completion handlers are `Fn`; each step's is called once, and takes its continuation from a cell.
fn once<A>(step: impl FnOnce(A) + 'static) -> impl Fn(A) + 'static {
    let step = Cell::new(Some(step));
    move |argument| {
        if let Some(step) = step.take() {
            step(argument);
        }
    }
}

fn snapshot(
    webview: &WKWebView,
    main: MainThreadMarker,
    rect: Option<CGRect>,
    drawn_width: Option<f64>,
    after_screen_updates: bool,
    done: impl FnOnce(Result<&NSImage, String>) + 'static,
) {
    let configuration = unsafe { WKSnapshotConfiguration::new(main) };
    unsafe {
        if let Some(rect) = rect {
            configuration.setRect(rect);
        }
        if let Some(width) = drawn_width {
            configuration.setSnapshotWidth(Some(&NSNumber::new_f64(width)));
        }
        configuration.setAfterScreenUpdates(after_screen_updates);
    }
    let done = once(done);
    let completion = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        let image = unsafe { image.as_ref() };
        done(match (image, unsafe { error.as_ref() }) {
            (Some(image), _) => Ok(image),
            (None, Some(error)) => Err(error.localizedDescription().to_string()),
            (None, None) => Err("WebKit gave no picture".into()),
        })
    });
    unsafe {
        webview.takeSnapshotWithConfiguration_completionHandler(Some(&configuration), &completion)
    };
}

fn script(
    webview: &WKWebView,
    main: MainThreadMarker,
    source: &str,
    done: impl FnOnce(Result<(), String>) + 'static,
) {
    let done = once(done);
    let completion = RcBlock::new(move |_: *mut AnyObject, error: *mut NSError| {
        done(match unsafe { error.as_ref() } {
            Some(error) => Err(error.localizedDescription().to_string()),
            None => Ok(()),
        })
    });
    unsafe {
        webview.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
            &NSString::from_str(source),
            None,
            None,
            &WKContentWorld::pageWorld(main),
            Some(&completion),
        );
    }
}

/// The system's window background colour in `webview`'s appearance.
fn window_background(webview: &WKWebView) -> Retained<CGColor> {
    let resolved = Cell::new(None);
    let resolve = RcBlock::new(|| resolved.set(Some(NSColor::windowBackgroundColor().CGColor())));
    webview
        .effectiveAppearance()
        .performAsCurrentDrawingAppearance(&resolve);
    drop(resolve);
    resolved
        .take()
        .expect("AppKit runs the block before it returns")
}

/// `image` over `background`, in the image's colour space, as a PNG without an alpha channel.
fn opaque_png(image: &NSImage, background: &CGColor) -> Result<Vec<u8>, String> {
    let picture =
        unsafe { image.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None) }
            .ok_or("the picture has no bitmap")?;
    let (width, height) = (
        CGImage::width(Some(&picture)),
        CGImage::height(Some(&picture)),
    );
    let space = CGImage::color_space(Some(&picture)).ok_or("the picture has no colour space")?;
    let context = unsafe {
        CGBitmapContextCreate(
            std::ptr::null_mut(),
            width,
            height,
            8,
            0,
            Some(&space),
            CGImageAlphaInfo::NoneSkipLast.0,
        )
    }
    .ok_or("the picture's colour space cannot be drawn opaque")?;
    let whole = CGRect::new(
        CGPoint::new(0.0, 0.0),
        CGSize::new(width as f64, height as f64),
    );
    CGContext::set_fill_color_with_color(Some(&context), Some(background));
    CGContext::fill_rect(Some(&context), whole);
    CGContext::draw_image(Some(&context), whole, Some(&picture));
    let flat =
        CGBitmapContextCreateImage(Some(&context)).ok_or("the opaque picture could not be made")?;
    let bitmap = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), &flat);
    let data = unsafe {
        bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
    }
    .ok_or("the picture could not be encoded")?;
    Ok(data.to_vec())
}
