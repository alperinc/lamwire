<p align="center">
  <img src="asset/lamwire_icon_trim.png" alt="" height="64">
</p>

<h1 align="center">Lamwire</h1>

<p align="center">
  <b>A free, open-source, Obsidian-style note-taking app that runs in your browser.</b><br>
  Markdown with live preview · wiki links · backlinks · a graph of your ideas.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-e67e22" alt="MIT License">
  <img src="https://img.shields.io/badge/build-none%20needed-e67e22" alt="No build step">
  <img src="https://img.shields.io/badge/languages-English%20%7C%20T%C3%BCrk%C3%A7e-e67e22" alt="English | Türkçe">
</p>

![Lamwire graph view](docs/screenshots/graph.jpg)

## Why Lamwire?

- **Free & open source.** No account, no subscription, no telemetry.
- **Your notes stay with you.** Everything is stored locally in your browser. Export to a JSON backup any time.
- **Zero setup.** Plain HTML, CSS and JavaScript. No build step, no framework, no `npm install`.
- **Built for linked thinking.** `[[Wiki links]]`, backlinks and an interactive graph turn a pile of notes into a map.

## Features

| | |
|---|---|
| ✍️ **Live preview editor** | Markdown marks hide everywhere except the line you are editing (or switch to raw source mode). |
| 🔗 **Wiki links & backlinks** | Link notes with `[[Note Name]]`, with autocomplete. Clicking a link to a note that doesn't exist yet creates it. Renaming a note updates every link. |
| 🕸️ **Graph view** | Force-directed graph of notes, folders and tags. Click to focus a note and its neighbours, double-click to open. Search and filter nodes, show or hide tags. Labels never overlap, and it stays smooth with hundreds of notes. |
| 🗂️ **Folders, tags & pins** | Organize with folders, add tags with the tag picker or inline `#tags` (nested `#tags/like-this` too), pin important notes. |
| 📅 **Daily notes** | `Ctrl+D` opens today's note from a template. |
| 🧭 **Local graph** | A small graph of the current note's connections, next to the editor. |
| ⌨️ **Command palette** | `Ctrl+K` to do anything from the keyboard. |
| 🧾 **Properties** | YAML frontmatter shown as a tidy properties panel. |
| ✅ **Tasks, code & images** | Clickable checkboxes, syntax-highlighted code blocks, and paste/drop images (compressed automatically). |
| 🎨 **Appearance** | Dark / light / system theme, 5 accent colours, 3 fonts, font size and line width. |
| 🧘 **Focus mode** | Just you and the text. |
| 🌍 **English & Türkçe** | English by default; switch in *Appearance → Language*. |

## Screenshots

| Focus a note in the graph | Search the graph |
|---|---|
| ![Graph focus](docs/screenshots/graph-focus.jpg) | ![Graph search](docs/screenshots/graph-search.jpg) |

| Live preview | Appearance settings |
|---|---|
| ![Live preview](docs/screenshots/live-preview.jpg) | ![Appearance](docs/screenshots/appearance.jpg) |

| Light theme: graph | Light theme: editor |
|---|---|
| ![Light graph](docs/screenshots/graph-light.jpg) | ![Light editor](docs/screenshots/editor-light.jpg) |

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

You can also host it for free on GitHub Pages, Netlify, Cloudflare Pages or any static host.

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

- Notes and tags are saved in your browser's **localStorage**. Nothing is sent anywhere.
- On first launch Lamwire loads sample notes from `database.json` / `tag.json` (`database.tr.json` / `tag.tr.json` for Turkish).
- Use **Export** in the command palette to download a JSON backup, and **Import** to restore or merge one. Newer versions of a note win.
- Clearing your browser data deletes your notes, so export a backup regularly.

## Project structure

```
index.html          App shell
obs.js              App logic: storage, editor, live preview, links, tags, UI
graph.js            Graph view (D3 force layout)
i18n.js             Translations (English, Türkçe)
obs.css             Styles and themes
database.json       Sample notes (English)
tag.json            Sample tags (English)
asset/              Logo and icons
docs/screenshots/   README images
```

Libraries (loaded from a CDN): [CodeMirror 5](https://codemirror.net/5/), [D3](https://d3js.org/), [Font Awesome](https://fontawesome.com/).

## Roadmap

- [ ] Folder-based storage (File System Access API) so notes live as `.md` files
- [ ] Offline support (PWA)
- [ ] Note templates
- [ ] Export to Markdown / HTML / PDF
- [ ] More languages

## Contributing

Issues and pull requests are welcome! To add a language, copy the `en` block in `i18n.js`, translate the strings and add it to `LANGS`.

## License

[MIT](LICENSE): free to use, modify and share.

---

<details>
<summary><b>🇹🇷 Türkçe</b></summary>

**Lamwire**, tarayıcıda çalışan, ücretsiz ve açık kaynaklı, Obsidian benzeri bir not alma uygulamasıdır.

- Canlı önizlemeli Markdown editörü, `[[wiki bağlantıları]]`, geri bağlantılar
- Notlar, klasörler ve etiketlerden oluşan etkileşimli grafik
- Günlük notlar, komut paleti (`Ctrl+K`), odak modu, koyu ve açık tema
- Hesap yok, sunucu yok: notlar tarayıcınızda (localStorage) saklanır, JSON olarak yedeklenebilir

**Kurulum:** klasörü herhangi bir statik sunucuyla açın (`python -m http.server 5600`) ve `http://localhost:5600` adresine gidin.

**Dil:** Varsayılan dil İngilizcedir. *Görünüm → Dil* bölümünden Türkçeye geçebilirsiniz.

</details>
