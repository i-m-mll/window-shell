//! The controls stay where the shell placed them while AppKit lays out the title bar outside any event, as it does when
//! a host changes the window's title or represented file from a timer or a background reply.

use block2::RcBlock;
use objc2::{rc::Retained, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSAutoresizingMaskOptions, NSBackingStoreType, NSWindow, NSWindowButton,
    NSWindowStyleMask, NSWindowTitleVisibility,
};
use objc2_foundation::{NSPoint, NSRect, NSSize, NSString, NSTimer, NSURL};
use objc2_web_kit::{WKWebView, WKWebViewConfiguration};
use std::{cell::Cell, cell::RefCell, ptr::NonNull};
use window_shell_geometry::{
    appkit::{activation_policy, observe_controls, present},
    Launch,
};

fn close_origin(window: &NSWindow) -> (f64, f64) {
    let frame = window
        .standardWindowButton(NSWindowButton::CloseButton)
        .expect("a titled window has a close button")
        .frame();
    (frame.origin.x, frame.origin.y)
}

const SAMPLES: u32 = 300;
const CHANGE_EVERY: u32 = 20;

fn main() {
    std::env::set_var(Launch::VARIABLE, "1");
    let main = MainThreadMarker::new().expect("the test runs on the main thread");
    let app = NSApplication::sharedApplication(main);
    app.setActivationPolicy(activation_policy());
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(main),
            NSRect::new(NSPoint::new(200.0, 200.0), NSSize::new(900.0, 620.0)),
            NSWindowStyleMask::Titled
                | NSWindowStyleMask::Closable
                | NSWindowStyleMask::Miniaturizable
                | NSWindowStyleMask::Resizable
                | NSWindowStyleMask::FullSizeContentView,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe { window.setReleasedWhenClosed(false) };
    window.setTitlebarAppearsTransparent(true);
    window.setTitleVisibility(NSWindowTitleVisibility::Hidden);
    let content = window
        .contentView()
        .expect("a titled window has a content view");
    let webview = unsafe {
        WKWebView::initWithFrame_configuration(
            WKWebView::alloc(main),
            content.bounds(),
            &WKWebViewConfiguration::new(main),
        )
    };
    webview.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    content.addSubview(&webview);
    present(main, &window);
    let observer = observe_controls(main, &window, &webview, |outcome| {
        outcome.expect("the controls are placed");
    });
    let placed = close_origin(&window);
    let displaced = RefCell::new(Vec::new());
    let tick = Cell::new(0);
    let sample = RcBlock::new(move |_: NonNull<NSTimer>| {
        let n = tick.get() + 1;
        tick.set(n);
        let now = close_origin(&window);
        if now != placed {
            displaced.borrow_mut().push((n, now));
        }
        match n % (2 * CHANGE_EVERY) {
            0 => window.setRepresentedURL(Some(&NSURL::fileURLWithPath_isDirectory(
                &NSString::from_str("/tmp/document.shell"),
                false,
            ))),
            CHANGE_EVERY => {
                window.setRepresentedURL(None);
                window.setTitle(&NSString::from_str(&format!("Title {n}")));
            }
            _ => {}
        }
        if n == SAMPLES {
            let displaced = displaced.borrow();
            if displaced.is_empty() {
                std::process::exit(0);
            }
            eprintln!(
                "the close button left its placed origin {placed:?} in {} of {SAMPLES} samples, first {:?}",
                displaced.len(),
                &displaced[..displaced.len().min(5)],
            );
            std::process::exit(1);
        }
    });
    let _timer: Retained<NSTimer> =
        unsafe { NSTimer::scheduledTimerWithTimeInterval_repeats_block(0.005, true, &sample) };
    let _observer = observer;
    app.run();
}
