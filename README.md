<p align="center">
  <img src="asset/lamwire_icon_trim.png" alt="" height="64">
</p>

<h1 align="center">Lamwire</h1>

<p align="center">
  <b>A free, open-source, Obsidian-style note-taking app for the browser and the desktop.</b><br>
  Markdown with live preview · wiki links · backlinks · a 2D and 3D graph of your ideas · optional end-to-end encrypted sync.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-e67e22" alt="MIT License">
  <img src="https://img.shields.io/badge/build-none%20needed-e67e22" alt="No build step">
  <img src="https://img.shields.io/badge/sync-end--to--end%20encrypted-e67e22" alt="End-to-end encrypted sync">
  <img src="https://img.shields.io/badge/languages-English%20%7C%20T%C3%BCrk%C3%A7e-e67e22" alt="English | Türkçe">
</p>

![Lamwire graph view](docs/screenshots/graph.jpg)

## Why Lamwire?

- **Free & open source.** No subscription, no telemetry.
- **Your notes stay with you.** Everything works offline and is stored on your device. Export to a JSON backup any time.
- **Sync without trusting the server.** Optional cloud sync on your own server, end-to-end encrypted: the server only ever stores ciphertext.
- **Web and desktop.** The same app runs in any browser and as a small desktop app for Windows, macOS and Linux.
- **Built for linked thinking.** `[[Wiki links]]`, backlinks and an interactive graph turn a pile of notes into a map.

## Features

| | |
|---|---|
| ✍️ **Live preview editor** | Markdown marks hide everywhere except the line you are editing (or switch to raw source mode). |
| 🔗 **Wiki links & backlinks** | Link notes with `[[Note Name]]`, with autocomplete. Clicking a link to a note that doesn't exist yet creates it. Renaming a note updates every link. |
| 🕸️ **Graph view** | Force-directed graph of notes, folders and tags. Click to focus a note and its neighbours, double-click to open. Search, show or hide tags. Labels never overlap, and it stays smooth with hundreds of notes. |
| 🧊 **3D graph** | One click switches the graph to 3D (WebGL). Same colours and behaviour; it stays fluid with 2,000+ nodes. |
| 🎨 **Graph colours** | Pick node colours separately for the dark and the light theme (*Appearance → Graph colors*). |
| ☁️ **Encrypted cloud sync** | Sign in to your Lamwire server and your notes follow you between the web app and the desktop app. Edits on two devices are merged; if both changed the same note, both versions are kept. |
| 🔐 **Two-step sign-in** | Protect the account with Google Authenticator (or any TOTP app). A recovery key gets you back in if you lose your password or phone. |
| 🖥️ **Desktop app** | A native app for Windows, macOS and Linux (Tauri) that works fully offline and syncs with your server. |
| 🗂️ **Folders, tags & pins** | Organize with folders, add tags with the tag picker or inline `#tags` (nested `#tags/like-this` too), pin important notes. |
| 📅 **Daily notes** | `Ctrl+D` opens today's note from a template. |
| 🧭 **Local graph** | A small graph of the current note's connections, next to the editor. |
| ⌨️ **Command palette** | `Ctrl+K` to do anything from the keyboard. |
| 🧾 **Properties** | YAML frontmatter shown as a tidy properties panel. |
| ✅ **Tasks, code & images** | Clickable checkboxes, syntax-highlighted code blocks, and paste/drop images (compressed automatically). |
| 🌗 **Appearance** | Dark / light / system theme, 5 accent colours, 3 fonts, font size and line width. |
| 🧘 **Focus mode** | Just you and the text. |
| 🌍 **English & Türkçe** | English by default; switch in *Appearance → Language*. |

## Screenshots

| 3D graph | Focus a note in the graph |
|---|---|
| ![3D graph](docs/screenshots/graph-3d.jpg) | ![Graph focus](docs/screenshots/graph-focus.jpg) |

| Search the graph | Live preview |
|---|---|
| ![Graph search](docs/screenshots/graph-search.jpg) | ![Live preview](docs/screenshots/live-preview.jpg) |

| Appearance and graph colours | Cloud sign-in |
|---|---|
| ![Appearance](docs/screenshots/appearance.jpg) | ![Cloud sign-in](docs/screenshots/cloud-signin.jpg) |

| Two-step sign-in |
|---|
| ![Two-step sign-in](docs/screenshots/cloud-2fa.jpg) |

## Getting started

Lamwire is a static site. Serve the folder with any static file server and open it in your browser:

```bash
git clone https://github.com/alperinc/lamwire.git
cd lamwire

# Python
python -m http.server 5600
# or Node
npx serve .
```

Then open **http://localhost:5600**.

> Opening `index.html` directly from disk (`file://`) won't load the sample notes, because browsers block `fetch` there. Use a local server as shown above.

You can also host it for free on GitHub Pages, Netlify, Cloudflare Pages or any static host. Without a sync server, everything stays in your browser.

## Cloud sync (optional)

Sync needs a small server of your own. The one in `server/` runs on **IIS / ASP.NET 4.8** (for example Windows hosting with Plesk) with **SQL Server**. It has no dependencies and no build step: IIS compiles it on the first request.

### How the encryption works

- Your password never leaves the device. From it, the app derives (PBKDF2-SHA256, 600,000 rounds, then HKDF) an **auth key**, which the server stores only as a salted hash, and a **wrap key**, which is never sent.
- Notes are encrypted on the device with a random **vault key** (AES-256-GCM). The server keeps the vault key only in wrapped form, plus one copy wrapped by your **recovery key**.
- The server stores each note as an opaque encrypted blob under `App_Data` (never served by IIS). The database holds accounts, sessions and a list of items, not note content.
- Only the first account can register; after that registration closes. Failed sign-ins are rate-limited, and two-step sign-in (TOTP) is available.
- Nobody, including the server owner, can reset your password or read your notes. Keep the recovery key somewhere safe.

### Setting up a server

1. Create an empty SQL Server database and a user for it.
2. Build the site folder: `powershell -ExecutionPolicy Bypass -File tools\build-site.ps1`. This creates `dist/` with the app and the server.
3. Upload the contents of `dist/` to the site root (HTTPS required).
4. On the server, copy `connectionStrings.example.config` to `connectionStrings.config` and fill in your database details. Never commit that file.
5. Open the site, click **Cloud off** in the status bar and create your account. Tables are created automatically.

The desktop app talks to the server from its own origin; `server/web.config` already allows it (`Lamwire.AllowedOrigins`).

## Desktop app

The `desktop/` folder wraps the app in a native window with [Tauri](https://tauri.app/). Every library and font is bundled, so it works offline. Notes live on the computer and sync with your server when you sign in.

### Download

Get the installer for your system from [Releases](https://github.com/alperinc/lamwire/releases):

| System | File |
|---|---|
| Windows 10 / 11 | `Lamwire_<version>_x64-setup.exe` |
| macOS (Apple Silicon and Intel) | `Lamwire_<version>_universal.dmg` |
| Linux | `.AppImage` (any distribution) or `.deb` (Debian, Ubuntu) |

The installers are not code-signed yet. On Windows choose *More info → Run anyway*; on macOS right-click the app and choose *Open* the first time; on Linux make the AppImage executable (`chmod +x`).

### Building

GitHub Actions (`.github/workflows/desktop.yml`) builds all three platforms on every pull request that touches the app, and pushing a tag such as `v1.0.1` attaches the installers to a draft release.

To build the Windows installer locally you need Node.js, Rust (`rustup`, MSVC toolchain), Visual Studio C++ tools and the Windows SDK, only on the machine that builds:

```powershell
cd desktop
powershell -ExecutionPolicy Bypass -File build.ps1
```

The installer appears in `desktop/src-tauri/target/release/bundle/nsis/`. Set `LAMWIRE_SERVER=https://your-server` before building to prefill the sync server address. The computers you install it on need nothing else.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Command palette |
| `Ctrl+N` | New note |
| `Ctrl+D` | Today's daily note |
| `Ctrl+E` | Toggle edit / reading view |
| `Ctrl+G` | Graph view |
| `Ctrl+B` | Toggle sidebar |
| `Ctrl+,` | Appearance settings |
| `Ctrl+Shift+F` | Focus mode |
| `Ctrl+Shift+L` | Toggle light / dark theme |
| `Alt+←` / `Alt+→` | Back / forward |
| `Esc` | Close dialogs, exit focus mode |

## Your data

- Notes and tags are saved on your device (browser storage, or the desktop app's storage). Without sync, nothing is sent anywhere.
- With sync, only encrypted data goes to the server you choose.
- On first launch Lamwire loads sample notes from `database.json` / `tag.json` (`database.tr.json` / `tag.tr.json` for Turkish).
- Use **Export** in the command palette to download a JSON backup, and **Import** to restore or merge one. Newer versions of a note win.
- On a shared computer, sign out with *Also remove the notes from this device* checked.

## Project structure

```
index.html          App shell
obs.js              App logic: storage, editor, live preview, links, tags, UI
graph.js            Graph view (D3 force layout) and graph colours
graph3d.js          3D graph view (3d-force-graph, loaded on demand)
sync.js             End-to-end encrypted cloud sync, sign-in, two-step setup
i18n.js             Translations (English, Türkçe)
obs.css             Styles and themes
database.json       Sample notes (English)
tag.json            Sample tags (English)
server/             Sync server for IIS / ASP.NET 4.8 + SQL Server
desktop/            Desktop app (Tauri)
tools/              Build scripts for the server site and the desktop app
asset/              Logo and icons
docs/screenshots/   README images
```

Libraries: [CodeMirror 5](https://codemirror.net/5/), [D3](https://d3js.org/), [3d-force-graph](https://github.com/vasturiano/3d-force-graph), [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), [Font Awesome](https://fontawesome.com/). The web app loads them from a CDN; the desktop app bundles them.

## Roadmap

- [ ] Folder-based storage (File System Access API) so notes live as `.md` files
- [ ] Offline support for the web app (PWA)
- [ ] Note templates
- [ ] Export to Markdown / HTML / PDF
- [x] macOS and Linux builds of the desktop app
- [ ] More languages

## Contributing

Issues and pull requests are welcome! To add a language, copy the `en` block in `i18n.js`, translate the strings and add it to `LANGS`.

## License

[MIT](LICENSE): free to use, modify and share.

---

<details>
<summary><b>🇹🇷 Türkçe</b></summary>

**Lamwire**, tarayıcıda ve masaüstünde çalışan, ücretsiz ve açık kaynaklı, Obsidian benzeri bir not alma uygulamasıdır.

- Canlı önizlemeli Markdown editörü, `[[wiki bağlantıları]]`, geri bağlantılar
- Notlar, klasörler ve etiketlerden oluşan 2D ve 3D etkileşimli grafik, tema başına grafik renkleri
- İsteğe bağlı, **uçtan uca şifreli** bulut senkronu: notlar cihazında şifrelenir, sunucu yalnızca şifreli veri görür
- Google Authenticator ile iki adımlı giriş ve kurtarma anahtarı
- İnternetsiz çalışan masaüstü uygulaması: Windows, macOS ve Linux ([Releases](https://github.com/alperinc/lamwire/releases))
- Günlük notlar, komut paleti (`Ctrl+K`), odak modu, koyu ve açık tema

**Kurulum:** klasörü herhangi bir statik sunucuyla açın (`python -m http.server 5600`) ve `http://localhost:5600` adresine gidin. Senkron sunucusu ve masaüstü uygulaması için yukarıdaki *Cloud sync* ve *Desktop app* bölümlerine bakın.

**Dil:** Varsayılan dil İngilizcedir. *Görünüm → Dil* bölümünden Türkçeye geçebilirsiniz.

</details>
