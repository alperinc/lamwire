/* ═══════════════════════════════════════════════════════
   LAMWIRE — i18n.js
   Arayüz metinleri: İngilizce (varsayılan) ve Türkçe.
   · _t('anahtar', { degisken }) → seçili dildeki metin ({degisken} yer tutucuları doldurulur)
   · HTML: data-i18n="anahtar" (metin), data-i18n-title, data-i18n-placeholder, data-i18n-aria
   · Dil Görünüm panelinden değişir; değişince sayfa yenilenir.
   ═══════════════════════════════════════════════════════ */

const I18N = {
    LANGS: { en: 'English', tr: 'Türkçe' },
    DEFAULT: 'en',
    lang: 'en',

    strings: {
        en: {
            'app.title': 'Lamwire — Note-taking app',
            'common.cancel': 'Cancel', 'common.ok': 'OK', 'common.save': 'Save', 'common.close': 'Close',
            'common.create': 'Create', 'common.done': 'Done',

            // Kenar çubuğu, araç çubuğu, boş durum (index.html)
            'sidebar.search': 'Search notes...', 'sidebar.newNote': 'Note', 'sidebar.newFolder': 'Folder',
            'sidebar.folders': 'Folders', 'sidebar.notes': 'Notes', 'sidebar.allNotes': 'All Notes',
            'sidebar.noResults': 'No results', 'sidebar.noNotes': 'No notes yet',
            'tb.sidebar': 'Sidebar (Ctrl+B)', 'tb.back': 'Back (Alt+←)', 'tb.forward': 'Forward (Alt+→)',
            'tb.newNote': 'New note (Ctrl+N)', 'tb.daily': 'Daily note (Ctrl+D)',
            'tb.edit': 'Edit: live preview (Ctrl+E)', 'tb.read': 'Reading view (Ctrl+E)', 'tb.graph': 'Graph (Ctrl+G)',
            'tb.focus': 'Focus mode (Ctrl+Shift+F)', 'tb.appearance': 'Appearance (Ctrl+,)', 'tb.theme': 'Toggle theme (Ctrl+Shift+L)',
            'tb.pin': 'Pin', 'tb.export': 'Export', 'tb.delete': 'Delete',
            'tb.themeDark': 'Dark theme (Ctrl+Shift+L)', 'tb.themeLight': 'Light theme (Ctrl+Shift+L)',
            'empty.desc': 'Select a note or create a new one. Write in Markdown, organize with folders and link your notes together.',
            'empty.kNew': 'Ctrl+N → New note', 'empty.kDaily': 'Ctrl+D → Daily note', 'empty.kPalette': 'Ctrl+K → Command palette', 'empty.kGraph': 'Ctrl+G → Graph',
            'editor.title': 'Note title...', 'editor.placeholder': 'Start writing... Markdown is supported.',
            'panel.backlinks': 'Backlinks', 'panel.localGraph': 'Local graph',
            'backlinks.empty': 'No notes link here', 'localGraph.empty': 'This note has no links yet',
            'palette.placeholder': 'Search notes or run a command...',
            'focus.exit': 'Exit focus mode', 'focus.exitTitle': 'Exit focus mode (Esc)',
            'status.ready': 'Ready', 'status.saved': '✓ Saved', 'status.unsaved': '● Unsaved', 'status.saveFailed': '⚠ Not saved',
            'status.words': '{n} words', 'status.chars': '{n} characters',
            'stat.notes': 'notes', 'stat.folders': 'folders', 'stat.tags': 'tags',

            // Veri
            'db.full': 'Storage is full — changes were NOT saved. Export a backup and remove large images.',
            'db.exported': 'Backup downloaded', 'db.backupName': 'lamwire_backup_{date}.json',
            'db.badJson': 'Could not read the file: not valid JSON',
            'db.notBackup': 'This is not a Lamwire backup (no notes list)',
            'db.importConfirm': '{n} notes will be imported and merged with your existing notes.\nIf a note exists in both, the newer version is kept. Continue?',
            'db.imported': 'Imported: {added} new, {updated} updated',
            'db.resetConfirm': 'The cache will be cleared and data reloaded from database.json and tag.json. Are you sure?',
            'folder.default': 'Notes', 'folder.daily': 'Daily',

            // Notlar
            'note.new': 'New note', 'note.untitled': 'Untitled', 'note.copySuffix': ' (Copy)',
            'note.created': 'New note created', 'note.createdNamed': '"{title}" created',
            'note.duplicateTitle': 'Another note is titled "{title}" — links may get mixed up',
            'note.linksUpdated': 'Links updated in {n} notes',
            'note.deleteConfirm': 'Delete "{title}"?', 'note.deleted': 'Note deleted', 'note.duplicated': 'Note duplicated',
            'note.pinned': 'Note pinned', 'note.unpinned': 'Unpinned', 'note.moved': 'Moved to "{folder}"',
            'note.open': 'Open {title}', 'note.missing': '"{title}" does not exist yet — click to create',
            'md.unresolved': 'This note does not exist yet — click to create', 'md.tagTitle': 'List notes with this tag',
            'md.properties': 'Properties',
            'img.alt': 'image', 'img.showCode': 'Click to show the full code', 'img.processing': 'Processing image...',
            'img.smaller': ' · {pct}% smaller', 'img.added': 'Image added · {w}×{h} · {size}{savings}',
            'task.markUndone': 'Mark as not done', 'task.markDone': 'Mark as done',
            'hint.newNote': 'new note',
            'fm.exists': 'This note already has a properties block', 'fm.added': 'Properties block added',

            // Klasörler
            'folder.newTitle': 'New Folder', 'folder.nameLabel': 'Folder name', 'folder.namePlaceholder': 'e.g. Projects, Daily, Coding',
            'folder.nameHelp': 'Folders help you organize your notes.', 'folder.nameRequired': 'Folder name is required',
            'folder.exists': 'A folder with this name already exists', 'folder.created': '"{name}" folder created',
            'folder.renameTitle': 'Rename Folder', 'folder.renameLabel': 'New folder name', 'folder.renamed': 'Folder renamed',
            'folder.hidden': '"{name}" hidden from the graph', 'folder.shown': '"{name}" shown in the graph',
            'folder.colorTitle': 'Folder color — {name}', 'folder.colorHelp': 'Enter a hex color code. The folder icon takes that color.',
            'folder.colorInvalid': 'Invalid color code — e.g. #e67e22', 'folder.colorUpdated': 'Folder color updated',
            'folder.deleteConfirm': 'Delete the "{name}" folder?\nIts notes will move to the first folder.', 'folder.deleted': 'Folder deleted',
            'folder.selected': '"{name}" folder selected',

            // Etiketler
            'tag.add': 'tag', 'tag.inlineTitle': 'Tag in the text — remove it from the text to delete',
            'tag.pickerTitle': 'Manage Tags', 'tag.pickerPlaceholder': 'Search, or press Enter to create a new tag...',
            'tag.pickerHelp': 'Pick an existing tag or create a new one.', 'tag.onNote': 'On this note', 'tag.all': 'All tags',
            'tag.none': 'No tags added yet', 'tag.noneAtAll': 'No tags yet', 'tag.createHint': 'Press Enter to create <strong>#{tag}</strong>',
            'tag.already': '#{tag} is already on this note', 'tag.listed': 'Showing notes tagged #{tag}',

            // Sağ tık menüleri
            'ctx.open': 'Open', 'ctx.pin': 'Pin', 'ctx.unpin': 'Unpin', 'ctx.duplicate': 'Duplicate', 'ctx.moveTo': 'Move to {folder}',
            'ctx.delete': 'Delete', 'ctx.newNote': 'New note', 'ctx.rename': 'Rename', 'ctx.color': 'Change color',
            'ctx.showGraph': 'Show in graph', 'ctx.hideGraph': 'Hide from graph', 'ctx.moveUp': 'Move up', 'ctx.moveDown': 'Move down',
            'ctx.deleteFolder': 'Delete folder',

            // Komut paleti
            'cmd.newNote': 'New Note', 'cmd.newNote.d': 'Create a note',
            'cmd.daily': 'Daily Note', 'cmd.daily.d': "Open or create today's note",
            'cmd.props': 'Add Properties', 'cmd.props.d': 'Add a YAML frontmatter block to the note',
            'cmd.appearance': 'Appearance', 'cmd.appearance.d': 'Theme, accent color, font, size and language',
            'cmd.toSource': 'Switch to Source Mode', 'cmd.toLive': 'Switch to Live Preview', 'cmd.source.d': 'Show / hide Markdown syntax everywhere',
            'cmd.liveToast': 'Live preview', 'cmd.sourceToast': 'Source mode',
            'cmd.split': 'Split View', 'cmd.split.d': 'Editor and reading view side by side',
            'cmd.focus': 'Focus Mode', 'cmd.focus.d': 'Text only: sidebar and toolbar are hidden',
            'cmd.back': 'Back', 'cmd.back.d': 'Go to the previous note', 'cmd.forward': 'Forward', 'cmd.forward.d': 'Go to the next note',
            'cmd.newFolder': 'New Folder', 'cmd.newFolder.d': 'Create a folder',
            'cmd.graph': 'Graph View', 'cmd.graph.d': 'Visualize connections',
            'cmd.tags': 'Manage Tags', 'cmd.tags.d': "Edit the active note's tags",
            'cmd.export': 'Export', 'cmd.export.d': 'Download a JSON backup',
            'cmd.import': 'Import', 'cmd.import.d': 'Load and merge a JSON backup',
            'cmd.reset': 'Reset Data', 'cmd.reset.d': 'Clear the cache',

            // Görünüm
            'ap.title': 'Appearance', 'ap.reset': 'Reset to defaults', 'ap.resetToast': 'Appearance reset to defaults',
            'ap.theme': 'Theme', 'ap.dark': 'Dark', 'ap.light': 'Light', 'ap.system': 'System',
            'ap.accent': 'Accent color', 'ap.editor': 'Editor', 'ap.live': 'Live preview', 'ap.source': 'Source',
            'ap.editorHint': 'In live preview, Markdown syntax only shows on the line with the cursor.',
            'ap.font': 'Font', 'ap.size': 'Font size', 'ap.width': 'Line width',
            'ap.widthHint': 'For long texts, "Narrow" (~70 characters per line) is easier to read.',
            'ap.language': 'Language', 'ap.languageHint': 'The page reloads to apply the language.',
            'accent.orange': 'Orange', 'accent.blue': 'Blue', 'accent.green': 'Green', 'accent.purple': 'Purple', 'accent.rose': 'Rose',
            'width.narrow': 'Narrow', 'width.medium': 'Medium', 'width.wide': 'Wide', 'width.full': 'Full',
            'theme.lightToast': 'Light theme', 'theme.darkToast': 'Dark theme',
            'focus.needNote': 'Open a note first to use focus mode', 'focus.on': 'Focus mode — press Esc to exit',

            // Günlük not
            'daily.opened': '{title} opened', 'daily.created': '{title} daily note created',
            'daily.agenda': 'Agenda', 'daily.notes': 'Notes', 'daily.todo': 'To-do', 'daily.tag': 'daily',

            // Grafik
            'graph.filter': 'Filter nodes...', 'graph.showTags': 'Show tags', 'graph.hideTags': 'Hide tags',
            'graph.zoomIn': 'Zoom in', 'graph.zoomOut': 'Zoom out', 'graph.fit': 'Fit to view', 'graph.refresh': 'Refresh',
            'graph.folder': 'Folder', 'graph.note': 'Note', 'graph.tag': 'Tag',
            'graph.folderLower': 'folder', 'graph.noteLower': 'note', 'graph.tagLower': 'tag',
            'graph.hint': 'Click: focus · Double-click: open',
            'graph.nNotes': '{n} notes', 'graph.nLinks': '{n} links', 'graph.nFolders': '{n} folders', 'graph.nTags': '{n} tags',
            'graph.openNote': 'Open Note', 'graph.viewFolder': 'View Folder', 'graph.filterTag': 'Filter by Tag',
            'graph.links': 'Links ({n})', 'graph.noLinks': 'No links', 'graph.updated': 'Graph updated',
        },

        tr: {
            'app.title': 'Lamwire — Not Alma Uygulaması',
            'common.cancel': 'İptal', 'common.ok': 'Tamam', 'common.save': 'Kaydet', 'common.close': 'Kapat',
            'common.create': 'Oluştur', 'common.done': 'Tamam',

            'sidebar.search': 'Notlarda ara...', 'sidebar.newNote': 'Not', 'sidebar.newFolder': 'Klasör',
            'sidebar.folders': 'Klasörler', 'sidebar.notes': 'Notlar', 'sidebar.allNotes': 'Tüm Notlar',
            'sidebar.noResults': 'Sonuç bulunamadı', 'sidebar.noNotes': 'Henüz not yok',
            'tb.sidebar': 'Kenar Çubuğu (Ctrl+B)', 'tb.back': 'Geri (Alt+←)', 'tb.forward': 'İleri (Alt+→)',
            'tb.newNote': 'Yeni Not (Ctrl+N)', 'tb.daily': 'Günlük Not (Ctrl+D)',
            'tb.edit': 'Düzenle: canlı önizleme (Ctrl+E)', 'tb.read': 'Okuma görünümü (Ctrl+E)', 'tb.graph': 'Graph (Ctrl+G)',
            'tb.focus': 'Odak Modu (Ctrl+Shift+F)', 'tb.appearance': 'Görünüm (Ctrl+,)', 'tb.theme': 'Tema Değiştir (Ctrl+Shift+L)',
            'tb.pin': 'Sabitle', 'tb.export': 'Dışa Aktar', 'tb.delete': 'Sil',
            'tb.themeDark': 'Koyu Tema (Ctrl+Shift+L)', 'tb.themeLight': 'Açık Tema (Ctrl+Shift+L)',
            'empty.desc': 'Bir not seçin veya yeni bir not oluşturun. Markdown ile yazın, klasörlerle düzenleyin, notlarınız arasında bağlantılar kurun.',
            'empty.kNew': 'Ctrl+N → Yeni Not', 'empty.kDaily': 'Ctrl+D → Günlük Not', 'empty.kPalette': 'Ctrl+K → Komut Paleti', 'empty.kGraph': 'Ctrl+G → Graph',
            'editor.title': 'Not Başlığı...', 'editor.placeholder': 'Yazmaya başlayın... Markdown desteklenir.',
            'panel.backlinks': 'Geri Bağlantılar', 'panel.localGraph': 'Yerel Grafik',
            'backlinks.empty': 'Bu nota bağlantı veren not yok', 'localGraph.empty': 'Bu notun henüz bağlantısı yok',
            'palette.placeholder': 'Not ara veya komut çalıştır...',
            'focus.exit': 'Odak modundan çık', 'focus.exitTitle': 'Odak modundan çık (Esc)',
            'status.ready': 'Hazır', 'status.saved': '✓ Kaydedildi', 'status.unsaved': '● Kaydedilmemiş', 'status.saveFailed': '⚠ Kaydedilemedi',
            'status.words': '{n} kelime', 'status.chars': '{n} karakter',
            'stat.notes': 'not', 'stat.folders': 'klasör', 'stat.tags': 'etiket',

            'db.full': 'Depolama dolu, değişiklikler KAYDEDİLEMEDİ. Dışa Aktar ile yedek alın, büyük görselleri silin.',
            'db.exported': 'Yedek indirildi', 'db.backupName': 'lamwire_yedek_{date}.json',
            'db.badJson': 'Dosya okunamadı: geçerli bir JSON değil',
            'db.notBackup': 'Bu bir Lamwire yedeği değil (notes listesi yok)',
            'db.importConfirm': '{n} not içe aktarılacak ve mevcut notlarla birleştirilecek.\nAynı nottan iki sürüm varsa daha yeni olan tutulur. Devam edilsin mi?',
            'db.imported': 'İçe aktarıldı: {added} yeni, {updated} güncellenen not',
            'db.resetConfirm': "Önbellek temizlenecek ve database.json + tag.json'dan yeniden yüklenecek. Emin misiniz?",
            'folder.default': 'Notlar', 'folder.daily': 'Günlük',

            'note.new': 'Yeni Not', 'note.untitled': 'İsimsiz Not', 'note.copySuffix': ' (Kopya)',
            'note.created': 'Yeni not oluşturuldu', 'note.createdNamed': '"{title}" oluşturuldu',
            'note.duplicateTitle': '"{title}" başlıklı başka bir not var: bağlantılar karışabilir',
            'note.linksUpdated': '{n} notta bağlantı güncellendi',
            'note.deleteConfirm': '"{title}" notunu silmek istediğinize emin misiniz?', 'note.deleted': 'Not silindi', 'note.duplicated': 'Not kopyalandı',
            'note.pinned': 'Not sabitlendi', 'note.unpinned': 'Sabitleme kaldırıldı', 'note.moved': '"{folder}" klasörüne taşındı',
            'note.open': '{title} notunu aç', 'note.missing': '"{title}" henüz yok: tıklayınca oluşturulur',
            'md.unresolved': 'Bu not henüz yok: tıklayınca oluşturulur', 'md.tagTitle': 'Bu etiketli notları listele',
            'md.properties': 'Özellikler',
            'img.alt': 'resim', 'img.showCode': 'Tıkla: tam kodu göster', 'img.processing': 'Resim işleniyor...',
            'img.smaller': ' · %{pct} küçültüldü', 'img.added': 'Resim eklendi · {w}×{h} · {size}{savings}',
            'task.markUndone': 'Tamamlanmadı olarak işaretle', 'task.markDone': 'Tamamlandı olarak işaretle',
            'hint.newNote': 'yeni not',
            'fm.exists': 'Bu notta zaten özellikler bloğu var', 'fm.added': 'Özellikler bloğu eklendi',

            'folder.newTitle': 'Yeni Klasör Oluştur', 'folder.nameLabel': 'Klasör Adı', 'folder.namePlaceholder': 'Örn: Projeler, Günlük, Kodlama',
            'folder.nameHelp': 'Klasörünüz notlarınızı organize etmek için kullanılır.', 'folder.nameRequired': 'Klasör adı gerekli',
            'folder.exists': 'Bu isimde klasör zaten var', 'folder.created': '"{name}" klasörü oluşturuldu',
            'folder.renameTitle': 'Klasörü Yeniden Adlandır', 'folder.renameLabel': 'Yeni Klasör Adı', 'folder.renamed': 'Klasör yeniden adlandırıldı',
            'folder.hidden': '"{name}" grafikten gizlendi', 'folder.shown': '"{name}" grafikte gösterildi',
            'folder.colorTitle': 'Klasör Rengi — {name}', 'folder.colorHelp': 'Hex renk kodu girin. Klasör ikonu o renge boyanır.',
            'folder.colorInvalid': 'Geçersiz renk kodu — örn: #e67e22', 'folder.colorUpdated': 'Klasör rengi güncellendi',
            'folder.deleteConfirm': '"{name}" klasörünü silmek istediğinize emin misiniz?\nİçindeki notlar ilk klasöre taşınacak.', 'folder.deleted': 'Klasör silindi',
            'folder.selected': '"{name}" klasörü seçildi',

            'tag.add': 'etiket', 'tag.inlineTitle': 'Metindeki #etiket: silmek için metinden kaldırın',
            'tag.pickerTitle': 'Etiketleri Yönet', 'tag.pickerPlaceholder': 'Ara veya Enter ile yeni etiket oluştur...',
            'tag.pickerHelp': 'Mevcut etiketlerden seçin veya yeni oluşturun.', 'tag.onNote': 'Bu Notta', 'tag.all': 'Tüm Etiketler',
            'tag.none': 'Henüz etiket eklenmemiş', 'tag.noneAtAll': 'Hiç etiket yok', 'tag.createHint': 'Enter ile <strong>#{tag}</strong> etiketini oluştur',
            'tag.already': '#{tag} zaten bu notta', 'tag.listed': '#{tag} etiketli notlar listelendi',

            'ctx.open': 'Aç', 'ctx.pin': 'Sabitle', 'ctx.unpin': 'Sabitlemeyi Kaldır', 'ctx.duplicate': 'Kopyala', 'ctx.moveTo': '{folder} klasörüne taşı',
            'ctx.delete': 'Sil', 'ctx.newNote': 'Yeni Not', 'ctx.rename': 'Yeniden Adlandır', 'ctx.color': 'Renk Değiştir',
            'ctx.showGraph': 'Grafikte Göster', 'ctx.hideGraph': 'Grafikte Gizle', 'ctx.moveUp': 'Yukarı Taşı', 'ctx.moveDown': 'Aşağı Taşı',
            'ctx.deleteFolder': 'Klasörü Sil',

            'cmd.newNote': 'Yeni Not', 'cmd.newNote.d': 'Not oluştur',
            'cmd.daily': 'Günlük Not', 'cmd.daily.d': 'Bugünün notunu aç veya oluştur',
            'cmd.props': 'Özellikler Ekle', 'cmd.props.d': 'Nota YAML frontmatter bloğu ekle',
            'cmd.appearance': 'Görünüm', 'cmd.appearance.d': 'Tema, vurgu rengi, yazı tipi, boyut ve dil',
            'cmd.toSource': 'Kaynak Moduna Geç', 'cmd.toLive': 'Canlı Önizlemeye Geç', 'cmd.source.d': 'Markdown işaretlerini her yerde göster / gizle',
            'cmd.liveToast': 'Canlı önizleme', 'cmd.sourceToast': 'Kaynak modu',
            'cmd.split': 'Bölünmüş Görünüm', 'cmd.split.d': 'Editör ve okuma görünümü yan yana',
            'cmd.focus': 'Odak Modu', 'cmd.focus.d': 'Sadece metin: kenar çubuğu ve araç çubuğu gizlenir',
            'cmd.back': 'Geri', 'cmd.back.d': 'Önceki nota dön', 'cmd.forward': 'İleri', 'cmd.forward.d': 'Sonraki nota git',
            'cmd.newFolder': 'Yeni Klasör', 'cmd.newFolder.d': 'Klasör oluştur',
            'cmd.graph': 'Graph Görünümü', 'cmd.graph.d': 'Bağlantıları görselleştir',
            'cmd.tags': 'Etiketleri Yönet', 'cmd.tags.d': 'Aktif notun etiketlerini düzenle',
            'cmd.export': 'Dışa Aktar', 'cmd.export.d': 'JSON yedek indir',
            'cmd.import': 'İçe Aktar', 'cmd.import.d': 'JSON yedeği yükle ve birleştir',
            'cmd.reset': 'Verileri Sıfırla', 'cmd.reset.d': 'Önbelleği temizle',

            'ap.title': 'Görünüm', 'ap.reset': 'Varsayılana dön', 'ap.resetToast': 'Görünüm varsayılana döndü',
            'ap.theme': 'Tema', 'ap.dark': 'Koyu', 'ap.light': 'Açık', 'ap.system': 'Sistem',
            'ap.accent': 'Vurgu rengi', 'ap.editor': 'Editör', 'ap.live': 'Canlı önizleme', 'ap.source': 'Kaynak',
            'ap.editorHint': 'Canlı önizlemede markdown işaretleri sadece imlecin olduğu satırda görünür.',
            'ap.font': 'Yazı tipi', 'ap.size': 'Yazı boyutu', 'ap.width': 'Satır genişliği',
            'ap.widthHint': 'Uzun yazılarda "Dar" (satırda ~70 karakter) okumayı kolaylaştırır.',
            'ap.language': 'Dil', 'ap.languageHint': 'Dili uygulamak için sayfa yenilenir.',
            'accent.orange': 'Turuncu', 'accent.blue': 'Mavi', 'accent.green': 'Yeşil', 'accent.purple': 'Mor', 'accent.rose': 'Gül',
            'width.narrow': 'Dar', 'width.medium': 'Orta', 'width.wide': 'Geniş', 'width.full': 'Tam',
            'theme.lightToast': 'Açık tema', 'theme.darkToast': 'Koyu tema',
            'focus.needNote': 'Odak modu için önce bir not açın', 'focus.on': 'Odak modu: çıkmak için Esc',

            'daily.opened': '{title} açıldı', 'daily.created': '{title} günlük notu oluşturuldu',
            'daily.agenda': 'Gündem', 'daily.notes': 'Notlar', 'daily.todo': 'Yapılacaklar', 'daily.tag': 'günlük',

            'graph.filter': 'Düğümleri filtrele...', 'graph.showTags': 'Etiketleri göster', 'graph.hideTags': 'Etiketleri gizle',
            'graph.zoomIn': 'Yakınlaştır', 'graph.zoomOut': 'Uzaklaştır', 'graph.fit': 'Ekrana sığdır', 'graph.refresh': 'Yenile',
            'graph.folder': 'Klasör', 'graph.note': 'Not', 'graph.tag': 'Etiket',
            'graph.folderLower': 'klasör', 'graph.noteLower': 'not', 'graph.tagLower': 'etiket',
            'graph.hint': 'Tıkla: odakla · Çift tıkla: aç',
            'graph.nNotes': '{n} not', 'graph.nLinks': '{n} bağlantı', 'graph.nFolders': '{n} klasör', 'graph.nTags': '{n} etiket',
            'graph.openNote': 'Notu Aç', 'graph.viewFolder': 'Klasörü Görüntüle', 'graph.filterTag': 'Etiketle Filtrele',
            'graph.links': 'Bağlantılar ({n})', 'graph.noLinks': 'Bağlantı yok', 'graph.updated': 'Graph güncellendi',
        },
    },

    // Kayıtlı dil (Görünüm ayarlarından) yoksa varsayılan: İngilizce
    init() {
        let lang = this.DEFAULT;
        try { lang = JSON.parse(localStorage.getItem('lamwire_appearance') || '{}').lang || this.DEFAULT; } catch (e) { }
        this.lang = this.strings[lang] ? lang : this.DEFAULT;
        document.documentElement.lang = this.lang;
    },

    t(key, vars) {
        const s = this.strings[this.lang][key] ?? this.strings.en[key] ?? key;
        return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
    },

    locale() { return this.lang === 'tr' ? 'tr-TR' : 'en-US'; },

    // Sabit HTML metinleri: data-i18n öznitelikleri
    applyStatic(root = document) {
        root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = this.t(el.dataset.i18n); });
        root.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = this.t(el.dataset.i18nTitle); });
        root.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = this.t(el.dataset.i18nPlaceholder); });
        root.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', this.t(el.dataset.i18nAria)); });
        document.title = this.t('app.title');
    },
};

I18N.init();
// Kısa ad: _t (obs.js / graph.js içinde "t" yerel değişken olarak çok kullanılıyor, çakışmasın)
const _t = (key, vars) => I18N.t(key, vars);

// Betik sayfanın sonunda yüklenir: sabit HTML metinleri hazır, hemen çevir
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => I18N.applyStatic());
else I18N.applyStatic();
