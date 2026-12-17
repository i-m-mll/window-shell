//! A picture of a region of a real `WKWebView`: it has the planned size, leaves out the elements marked excluded and
//! draws them again afterwards, refuses a region outside the viewport, and is opaque where the page draws nothing.

use block2::RcBlock;
use objc2::{rc::Retained, AnyThread, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAppearanceCustomization, NSApplication, NSApplicationActivationPolicy, NSBackingStoreType,
    NSBitmapImageRep, NSColor, NSColorSpace, NSImage, NSWindow, NSWindowStyleMask,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{
    NSData, NSError, NSNumber, NSObjectNSKeyValueCoding, NSPoint, NSRect, NSSize, NSString, NSTimer,
};
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView, WKWebViewConfiguration};
use std::{cell::Cell, ptr::NonNull, rc::Rc};
use window_shell_capture::{appkit::capture, CaptureError, Region};

const PAGE: &str = r#"<!doctype html><html><body style="margin:0;background:transparent">
<div style="position:absolute;left:0;top:0;width:200px;height:100px;background:#0000ff"></div>
<div data-window-shell-capture="exclude"
     style="position:absolute;left:50px;top:25px;width:100px;height:50px;background:#ff0000"></div>
</body></html>"#;

type Rgb = (f64, f64, f64);

fn fail(message: String) -> ! {
    eprintln!("{message}");
    std::process::exit(1);
}

fn srgb(color: &NSColor) -> Rgb {
    let color = color
        .colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())
        .unwrap_or_else(|| fail("a colour has no sRGB form".into()));
    (
        color.redComponent(),
        color.greenComponent(),
        color.blueComponent(),
    )
}

fn near(a: Rgb, b: Rgb) -> bool {
    (a.0 - b.0).abs() < 0.06 && (a.1 - b.1).abs() < 0.06 && (a.2 - b.2).abs() < 0.06
}

fn blue((r, _, b): Rgb) -> bool {
    b > 0.8 && r < 0.2
}

fn red((r, _, b): Rgb) -> bool {
    r > 0.8 && b < 0.2
}

fn centre(bitmap: &NSBitmapImageRep) -> Rgb {
    let color = bitmap
        .colorAtX_y(bitmap.pixelsWide() / 2, bitmap.pixelsHigh() / 2)
        .unwrap_or_else(|| fail("the picture has no centre pixel".into()));
    srgb(&color)
}

fn decoded(png: &[u8]) -> Retained<NSBitmapImageRep> {
    NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &NSData::with_bytes(png))
        .unwrap_or_else(|| fail("the picture is not an image".into()))
}

fn picture(result: Result<Vec<u8>, CaptureError>) -> Retained<NSBitmapImageRep> {
    decoded(&result.unwrap_or_else(|error| fail(format!("the capture failed: {error}"))))
}

/// The webview as drawn now in `rect`, without the capture.
fn drawn(
    main: MainThreadMarker,
    webview: &WKWebView,
    rect: CGRect,
    done: impl FnOnce(Retained<NSBitmapImageRep>) + 'static,
) {
    let configuration = unsafe { WKSnapshotConfiguration::new(main) };
    unsafe {
        configuration.setRect(rect);
        configuration.setAfterScreenUpdates(true);
    }
    let done = Cell::new(Some(done));
    let completion = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
        let image =
            unsafe { image.as_ref() }.unwrap_or_else(|| fail("WebKit gave no snapshot".into()));
        let cg =
            unsafe { image.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None) }
                .unwrap_or_else(|| fail("the snapshot has no bitmap".into()));
        if let Some(done) = done.take() {
            done(NSBitmapImageRep::initWithCGImage(
                NSBitmapImageRep::alloc(),
                &cg,
            ));
        }
    });
    unsafe {
        webview.takeSnapshotWithConfiguration_completionHandler(Some(&configuration), &completion)
    };
}

fn rect(x: f64, y: f64, width: f64, height: f64) -> CGRect {
    CGRect::new(CGPoint::new(x, y), CGSize::new(width, height))
}

fn main() {
    let main = MainThreadMarker::new().expect("the test runs on the main thread");
    let app = NSApplication::sharedApplication(main);
    app.setActivationPolicy(NSApplicationActivationPolicy::Prohibited);
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(main),
            NSRect::new(NSPoint::new(200.0, 200.0), NSSize::new(600.0, 400.0)),
            NSWindowStyleMask::Borderless,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe { window.setReleasedWhenClosed(false) };
    window.setOpaque(false);
    window.setBackgroundColor(Some(&NSColor::clearColor()));
    let content = window.contentView().expect("a window has a content view");
    let webview = unsafe {
        WKWebView::initWithFrame_configuration(
            WKWebView::alloc(main),
            content.bounds(),
            &WKWebViewConfiguration::new(main),
        )
    };
    unsafe {
        webview.setValue_forKey(
            Some(&NSNumber::new_bool(false)),
            &NSString::from_str("drawsBackground"),
        )
    };
    content.addSubview(&webview);
    window.orderFrontRegardless();
    unsafe { webview.loadHTMLString_baseURL(&NSString::from_str(PAGE), None) };
    let scale = window.backingScaleFactor();

    let started = Rc::new(Cell::new(false));
    let deadline = Rc::new(Cell::new(0u32));
    let poll = RcBlock::new(move |_: NonNull<NSTimer>| {
        deadline.set(deadline.get() + 1);
        if deadline.get() > 600 {
            fail("the capture gave no answer within 30 seconds".into());
        }
        if started.get() || unsafe { webview.isLoading() } {
            return;
        }
        started.set(true);
        let webview = webview.clone();
        drawn(
            main,
            &webview.clone(),
            rect(0.0, 0.0, 1.0, 1.0),
            move |_| {
                let region = Region {
                    x: 0.0,
                    y: 0.0,
                    width: 200.0,
                    height: 100.0,
                };
                let after = webview.clone();
                capture(main, &webview.clone(), region, move |result| {
                    let shot = picture(result);
                    let size = (shot.pixelsWide() as f64, shot.pixelsHigh() as f64);
                    if size != (200.0 * scale, 100.0 * scale) {
                        fail(format!(
                            "a 200x100 region at {scale}x gave a picture of {size:?} pixels"
                        ));
                    }
                    let seen = centre(&shot);
                    if !blue(seen) {
                        fail(format!("the excluded element is in the picture: its centre is {seen:?}, not blue"));
                    }
                    let covers =
                        unsafe { after.superview() }.map_or(0, |view| view.subviews().len());
                    if covers != 1 {
                        fail(format!("the cover is still over the webview: its superview has {covers} subviews"));
                    }
                    let webview = after.clone();
                    drawn(main, &after, rect(50.0, 25.0, 100.0, 50.0), move |shown| {
                        let seen = centre(&shown);
                        if !red(seen) {
                            fail(format!("the excluded element was not drawn again: its centre is {seen:?}, not red"));
                        }
                        let outside = Region {
                            x: 1000.0,
                            y: 1000.0,
                            width: 10.0,
                            height: 10.0,
                        };
                        let next = webview.clone();
                        capture(main, &webview, outside, move |result| {
                            if result != Err(CaptureError::RegionNotVisible) {
                                fail(format!(
                                    "a region outside the viewport gave {:?}",
                                    result.map(|png| png.len())
                                ));
                            }
                            let undrawn = Region {
                                x: 400.0,
                                y: 250.0,
                                width: 100.0,
                                height: 100.0,
                            };
                            let appearance = next.effectiveAppearance();
                            capture(main, &next, undrawn, move |result| {
                                let shot = picture(result);
                                if shot.hasAlpha() {
                                    fail("a region the page leaves undrawn gave a picture with an alpha channel".into());
                                }
                                let expected = Cell::new(None);
                                let resolve = RcBlock::new(|| {
                                    expected.set(Some(srgb(&NSColor::windowBackgroundColor())))
                                });
                                appearance.performAsCurrentDrawingAppearance(&resolve);
                                let expected = expected.take().unwrap();
                                let seen = centre(&shot);
                                if !near(seen, expected) {
                                    fail(format!("an undrawn region is {seen:?}, not the window background {expected:?}"));
                                }
                                std::process::exit(0);
                            });
                        });
                    });
                });
            },
        );
    });
    let _timer: Retained<NSTimer> =
        unsafe { NSTimer::scheduledTimerWithTimeInterval_repeats_block(0.05, true, &poll) };
    let _window = window;
    app.run();
}
