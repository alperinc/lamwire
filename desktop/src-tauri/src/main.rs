// Lamwire desktop: a native window around the same app as the web version.
// Notes are kept in the window's local storage on this computer; cloud sync (sync.js)
// talks to your Lamwire server directly, end-to-end encrypted.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Lamwire");
}
