//! A picture of a region of a webview's viewport, as WebKit draws it, for a note of the notes layer.
//!
//! The page's elements marked `data-window-shell-capture="exclude"` (the notes layer) are left out of the picture.
//! While they are hidden, a frozen picture of the whole webview lies over it, so the user never sees the page without
//! them; they are shown again, and the cover removed, whether or not the picture was taken.
//!
//! A picture has no transparent pixels. Where the page leaves the webview undrawn or partly transparent, as over a
//! transparent window's material, the picture shows the system's window background colour in the webview's
//! appearance, which is what such a material looks like behind an opaque window, light or dark.
//!
//! A picture has at most [`PICTURE_MAX_PIXELS`]: a larger region is drawn smaller. Its PNG has at most
//! [`PICTURE_MAX_BYTES`], or the capture is refused. Both limits are stated once, in the `notes` package's
//! `limits.ts`, which this crate's build script reads.

#[cfg(all(target_os = "macos", feature = "appkit"))]
pub mod appkit;

use serde::{Deserialize, Serialize};
use std::fmt;

include!(concat!(env!("OUT_DIR"), "/limits.rs"));

/// A region of the viewport in CSS pixels, as `getBoundingClientRect()` gives it.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Region {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Why a region gave no picture, as the page receives it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RefusalCode {
    /// None of the region is in the viewport, or it has no area.
    RegionNotVisible,
    /// The picture's PNG is over [`PICTURE_MAX_BYTES`].
    PictureTooLarge,
    /// WebKit or AppKit took or encoded no picture.
    CaptureFailed,
}

/// The page's answer when a region gave no picture: `{code}`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Refusal {
    pub code: RefusalCode,
}

/// Why a capture gave no picture, with the reason of a failure for the shell to log. The page receives only its
/// [`Refusal`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CaptureError {
    RegionNotVisible,
    PictureTooLarge,
    Failed(String),
}

impl CaptureError {
    pub fn refusal(&self) -> Refusal {
        let code = match self {
            Self::RegionNotVisible => RefusalCode::RegionNotVisible,
            Self::PictureTooLarge => RefusalCode::PictureTooLarge,
            Self::Failed(_) => RefusalCode::CaptureFailed,
        };
        Refusal { code }
    }
}

impl fmt::Display for CaptureError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::RegionNotVisible => f.write_str("the region is not in the viewport"),
            Self::PictureTooLarge => {
                write!(f, "the picture's PNG is over {PICTURE_MAX_BYTES} bytes")
            }
            Self::Failed(reason) => f.write_str(reason),
        }
    }
}

impl std::error::Error for CaptureError {}

/// A region of the webview in its own points, and the width in points WebKit draws it at.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shot {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub drawn_width: f64,
}

/// The part of `region` inside a viewport of `viewport` CSS pixels, in the webview's points at `zoom`, drawn small
/// enough that at `scale` pixels per point it has at most [`PICTURE_MAX_PIXELS`]. Nothing when no part has an area.
pub fn shot(region: &Region, viewport: (f64, f64), zoom: f64, scale: f64) -> Option<Shot> {
    let left = region.x.max(0.0);
    let top = region.y.max(0.0);
    let right = (region.x + region.width).min(viewport.0);
    let bottom = (region.y + region.height).min(viewport.1);
    if !(right - left >= 1.0 && bottom - top >= 1.0) {
        return None;
    }
    let (width, height) = ((right - left) * zoom, (bottom - top) * zoom);
    let pixels = (width * scale).ceil() * (height * scale).ceil();
    let shrink = (PICTURE_MAX_PIXELS as f64 / pixels).sqrt().min(1.0);
    let drawn_width = if shrink < 1.0 {
        // Whole pixels on both sides, rounded down so that WebKit's rounding up of the height stays within the limit.
        ((width * scale * shrink).floor() - 1.0) / scale
    } else {
        width
    };
    Some(Shot {
        x: left * zoom,
        y: top * zoom,
        width,
        height,
        drawn_width,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn region(x: f64, y: f64, width: f64, height: f64) -> Region {
        Region {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn a_region_partly_outside_the_viewport_gives_its_visible_part() {
        let planned = shot(
            &region(-50.0, 700.0, 200.0, 300.0),
            (1200.0, 800.0),
            1.0,
            2.0,
        )
        .unwrap();
        assert_eq!(
            (planned.x, planned.y, planned.width, planned.height),
            (0.0, 700.0, 150.0, 100.0)
        );
        assert_eq!(planned.drawn_width, 150.0);
        let zoomed = shot(&region(10.0, 20.0, 100.0, 50.0), (1200.0, 800.0), 1.25, 2.0).unwrap();
        assert_eq!(
            (zoomed.x, zoomed.y, zoomed.width, zoomed.height),
            (12.5, 25.0, 125.0, 62.5)
        );
    }

    #[test]
    fn a_region_outside_the_viewport_or_without_area_gives_none() {
        for rect in [
            region(1300.0, 10.0, 100.0, 100.0),
            region(10.0, -200.0, 100.0, 100.0),
            region(10.0, 10.0, 0.0, 100.0),
            region(10.0, 10.0, 100.0, 0.0),
        ] {
            assert_eq!(shot(&rect, (1200.0, 800.0), 1.0, 2.0), None, "{rect:?}");
        }
    }

    #[test]
    fn a_whole_window_on_a_dense_display_is_within_the_picture_limit() {
        for (width, height, scale) in [
            (2560.0, 1600.0, 2.0),
            (3008.0, 1692.0, 2.0),
            (1200.0, 9000.0, 3.0),
        ] {
            let planned = shot(
                &region(0.0, 0.0, width, height),
                (width, height),
                1.0,
                scale,
            )
            .unwrap();
            let pixel_width = (planned.drawn_width * scale).round();
            let pixel_height = (pixel_width * planned.height / planned.width).ceil();
            assert!(
                pixel_width * pixel_height <= PICTURE_MAX_PIXELS as f64,
                "{width}x{height}@{scale}"
            );
            assert!(
                pixel_width * pixel_height > 0.9 * PICTURE_MAX_PIXELS as f64,
                "{width}x{height}@{scale}"
            );
        }
    }

    #[test]
    fn the_wire_forms_are_those_the_page_sends_and_reads() {
        let region: Region =
            serde_json::from_str(r#"{"x":1,"y":2.5,"width":3,"height":4}"#).unwrap();
        assert_eq!(
            region,
            Region {
                x: 1.0,
                y: 2.5,
                width: 3.0,
                height: 4.0
            }
        );
        assert!(
            serde_json::from_str::<Region>(r#"{"x":1,"y":2,"width":3,"height":4,"z":0}"#).is_err()
        );
        let codes = [
            (CaptureError::RegionNotVisible, "region_not_visible"),
            (CaptureError::PictureTooLarge, "picture_too_large"),
            (
                CaptureError::Failed("WebKit gave no picture".into()),
                "capture_failed",
            ),
        ];
        for (error, code) in codes {
            assert_eq!(
                serde_json::to_string(&error.refusal()).unwrap(),
                format!(r#"{{"code":"{code}"}}"#)
            );
        }
    }
}
