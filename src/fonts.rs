use std::collections::BTreeSet;
use windows_sys::Win32::Graphics::Gdi::{
    DEFAULT_CHARSET, EnumFontFamiliesExW, GetDC, LOGFONTW, ReleaseDC, TEXTMETRICW,
};

unsafe extern "system" fn collect(
    font: *const LOGFONTW,
    _: *const TEXTMETRICW,
    _: u32,
    context: isize,
) -> i32 {
    // EnumFontFamiliesExW invokes this synchronously on the calling thread.
    let (name, set) = unsafe {
        (
            &(*font).lfFaceName,
            &mut *(context as *mut BTreeSet<String>),
        )
    };
    let n = name.iter().position(|&c| c == 0).unwrap_or(name.len());
    let label = String::from_utf16_lossy(&name[..n]);
    if !label.is_empty() && !label.starts_with('@') {
        set.insert(label);
    }
    1
}

pub fn installed() -> BTreeSet<String> {
    let mut fonts = BTreeSet::<String>::new();
    let query = LOGFONTW {
        lfCharSet: DEFAULT_CHARSET,
        ..Default::default()
    };
    // A DC acquired for the screen must be released on this thread.
    unsafe {
        let dc = GetDC(std::ptr::null_mut());
        if !dc.is_null() {
            EnumFontFamiliesExW(
                dc,
                &query,
                Some(collect),
                (&mut fonts as *mut _) as isize,
                0,
            );
            ReleaseDC(std::ptr::null_mut(), dc);
        }
    }
    fonts
}
