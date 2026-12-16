use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
mod win {
    use std::ffi::c_void;
    use std::ptr::null_mut;

    use tauri::WebviewWindow;
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, FindWindowW, GetWindowLongPtrW, SetWindowLongPtrW,
        SetWindowPos, GWLP_HWNDPARENT, GWL_EXSTYLE, HWND_BOTTOM, HWND_NOTOPMOST, HWND_TOPMOST,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe extern "system" fn enum_find_defview(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let defview_cls = wide("SHELLDLL_DefView");
        let child = FindWindowExW(hwnd, null_mut(), defview_cls.as_ptr(), null_mut());
        if !child.is_null() {
            let out_ptr = lparam as *mut HWND;
            if !out_ptr.is_null() {
                *out_ptr = hwnd;
            }
            return 0; // stop enumeration
        }
        1
    }

    /// Finds the desktop shell host window (Progman or WorkerW owning SHELLDLL_DefView).
    /// Setting GWLP_HWNDPARENT to this window keeps our widget interactive, behind apps,
    /// and immune to Win+D ("Show Desktop") minimization on Windows 10 & Windows 11.
    fn find_desktop_owner() -> HWND {
        unsafe {
            let progman_cls = wide("Progman");
            let progman = FindWindowW(progman_cls.as_ptr(), null_mut());

            let defview_cls = wide("SHELLDLL_DefView");
            if !progman.is_null() {
                let direct = FindWindowExW(progman, null_mut(), defview_cls.as_ptr(), null_mut());
                if !direct.is_null() {
                    return progman;
                }
            }

            let mut found: HWND = null_mut();
            EnumWindows(Some(enum_find_defview), (&mut found as *mut HWND) as LPARAM);
            if !found.is_null() {
                return found;
            }
            progman
        }
    }

    fn get_hwnd(window: &WebviewWindow) -> Option<HWND> {
        window.hwnd().ok().map(|h| h.0 as *mut c_void)
    }

    pub fn apply_tool_window_and_corners(window: &WebviewWindow) {
        let Some(hwnd) = get_hwnd(window) else {
            return;
        };
        unsafe {
            // Hide from taskbar & Alt+Tab cleanly
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next_ex = (ex | (WS_EX_TOOLWINDOW as isize)) & !(WS_EX_APPWINDOW as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex);

            // Native Windows 11 crisp rounded corners on Acrylic surface
            let pref = DWMWCP_ROUND;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                (&pref as *const i32) as *const c_void,
                std::mem::size_of::<i32>() as u32,
            );
        }
    }

    pub fn apply_pin_mode(window: &WebviewWindow, pin_mode: &str) {
        let Some(hwnd) = get_hwnd(window) else {
            return;
        };
        unsafe {
            if pin_mode.eq_ignore_ascii_case("top") {
                SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            } else {
                SetWindowPos(
                    hwnd,
                    HWND_NOTOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
                let owner = find_desktop_owner();
                if !owner.is_null() {
                    SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner as isize);
                }
                SetWindowPos(
                    hwnd,
                    HWND_BOTTOM,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }

    pub fn send_to_bottom_if_desktop_mode(window: &WebviewWindow, pin_mode: &str) {
        if pin_mode.eq_ignore_ascii_case("top") {
            return;
        }
        let Some(hwnd) = get_hwnd(window) else {
            return;
        };
        unsafe {
            SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    pub fn apply_frosted_glass(window: &WebviewWindow, dark: bool, opacity: f32) {
        // Subtle Windows Acrylic backdrop blur; CSS handles precise tint/opacity layering
        let clamped = opacity.clamp(0.25, 1.0);
        let alpha = (clamped * 72.0).round() as u8;
        let color = if dark {
            (18, 22, 30, alpha)
        } else {
            (248, 250, 253, alpha)
        };
        let _ = window_vibrancy::apply_acrylic(window, Some(color));
    }

    const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const VALUE_NAME: &str = "MyWord";

    pub fn set_autostart(enabled: bool) -> Result<(), String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu
            .create_subkey(RUN_SUBKEY)
            .map_err(|e| format!("无法访问开机自启注册表项: {}", e))?;

        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("无法获取当前程序路径: {}", e))?;
            let cmd = format!("\"{}\" --autostart", exe.to_string_lossy());
            key.set_value(VALUE_NAME, &cmd)
                .map_err(|e| format!("写入开机自启项失败: {}", e))?;
        } else {
            match key.delete_value(VALUE_NAME) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("移除开机自启项失败: {}", e)),
            }
        }
        Ok(())
    }

    pub fn is_autostart_enabled() -> bool {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        hkcu.open_subkey(RUN_SUBKEY)
            .ok()
            .and_then(|k| k.get_value::<String, _>(VALUE_NAME).ok())
            .is_some()
    }
}

pub fn apply_tool_window_and_corners(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    win::apply_tool_window_and_corners(window);
    #[cfg(not(target_os = "windows"))]
    let _ = window;
}

pub fn apply_pin_mode(window: &WebviewWindow, pin_mode: &str) {
    #[cfg(target_os = "windows")]
    win::apply_pin_mode(window, pin_mode);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, pin_mode);
    }
}

pub fn send_to_bottom_if_desktop_mode(window: &WebviewWindow, pin_mode: &str) {
    #[cfg(target_os = "windows")]
    win::send_to_bottom_if_desktop_mode(window, pin_mode);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, pin_mode);
    }
}

pub fn apply_frosted_glass(window: &WebviewWindow, dark: bool, opacity: f32) {
    #[cfg(target_os = "windows")]
    win::apply_frosted_glass(window, dark, opacity);
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, dark, opacity);
    }
}

pub fn set_autostart(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        win::set_autostart(enabled)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
        Ok(())
    }
}

#[allow(dead_code)]
pub fn is_autostart_enabled() -> bool {
    #[cfg(target_os = "windows")]
    {
        win::is_autostart_enabled()
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}
