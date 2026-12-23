//! Keep the standard macOS window controls aligned with the web toolbar.

#[tauri::command]
pub async fn align_native_titlebar(
    window: tauri::WebviewWindow,
    center_y: f64,
) -> Result<Option<f64>, String> {
    if !center_y.is_finite() || center_y <= 0.0 {
        return Err("invalid_titlebar_position".into());
    }

    #[cfg(target_os = "macos")]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        window
            .with_webview(move |webview| {
                let _ = send.send(align(&webview, center_y));
            })
            .map_err(|error| error.to_string())?;
        receive.await.map_err(|error| error.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Ok(None)
    }
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
fn align(webview: &tauri::webview::PlatformWebview, center_y: f64) -> Option<f64> {
    use objc2_app_kit::{NSView, NSWindow, NSWindowButton, NSWindowStyleMask};

    // SAFETY: Tauri's with_webview callback runs on the AppKit main thread.
    // These handles belong to the live window and WKWebView for this callback.
    let window = unsafe { webview.ns_window().cast::<NSWindow>().as_ref() }?;
    let content = unsafe { webview.inner().cast::<NSView>().as_ref() }?;
    if window.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return None;
    }

    let viewport = content.bounds();
    if viewport.size.height < center_y {
        return None;
    }
    let flipped = content.isFlipped();
    let top = viewport.origin.y + if flipped { 0.0 } else { viewport.size.height };
    let target_y = top + if flipped { center_y } else { -center_y };
    #[cfg(debug_assertions)]
    let from_top = |y: f64| if flipped { y - top } else { top - y };

    let mut right_edge = 0.0_f64;
    #[cfg(debug_assertions)]
    let mut measurements = Vec::new();

    for kind in [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ] {
        let button = window.standardWindowButton(kind)?;
        // SAFETY: The button and its parent are live AppKit views on the main thread.
        let parent = unsafe { button.superview() }?;
        let rect = button.convertRect_toView(button.bounds(), Some(content));
        if rect.size.width <= 0.0 || rect.size.height <= 0.0 {
            return None;
        }

        let mut target = rect.origin;
        target.x += rect.size.width / 2.0;
        target.y = target_y;
        let target = content.convertPoint_toView(target, Some(&parent));
        let frame = button.frame();
        let mut origin = frame.origin;
        origin.y = target.y - frame.size.height / 2.0;
        if (origin.y - frame.origin.y).abs() > 0.25 {
            button.setFrameOrigin(origin);
        }

        let aligned = button.convertRect_toView(button.bounds(), Some(content));
        right_edge = right_edge.max(aligned.origin.x + aligned.size.width - viewport.origin.x);
        #[cfg(debug_assertions)]
        measurements.push((
            from_top(rect.origin.y + rect.size.height / 2.0),
            from_top(aligned.origin.y + aligned.size.height / 2.0),
        ));
    }

    #[cfg(debug_assertions)]
    if std::env::var_os("VOX_SMOKE_TITLEBAR").is_some() {
        eprintln!(
            "Vox titlebar target={center_y:.2} centers={measurements:?} right={right_edge:.2}"
        );
    }
    right_edge.is_finite().then_some(right_edge)
}
