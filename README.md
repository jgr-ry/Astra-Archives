<div align="center">

<img src="docs/readme/hero-en.jpg" alt="Astra Archives — documents, spreadsheets, presentations and PDF in one app" width="100%">

<p><b>English</b> · <a href="README.es.md">Español</a></p>

<a href="https://github.com/jgr-ry/Astra-Archives/releases/latest"><img src="https://img.shields.io/github/v/release/jgr-ry/Astra-Archives?style=for-the-badge&label=release&color=c04bff" alt="Latest release"></a>
<a href="https://github.com/jgr-ry/Astra-Archives/releases"><img src="https://img.shields.io/github/downloads/jgr-ry/Astra-Archives/total?style=for-the-badge&label=downloads&color=ff6ab0" alt="downloads"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-free_to_use-34c759?style=for-the-badge" alt="license"></a>
<a href="https://github.com/jgr-ry/Astra-Archives/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/jgr-ry/Astra-Archives/ci.yml?branch=main&style=for-the-badge&label=CI" alt="CI"></a>
<br>
<img src="https://img.shields.io/badge/Windows-10_%7C_11-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows 10 | 11">
<img src="https://img.shields.io/badge/Electron-45-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron 45">
<img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19">
<img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript strict">
<img src="https://img.shields.io/badge/app_in-Spanish-8a7dff?style=flat-square" alt="app in Spanish">

<br><br>

<a href="https://github.com/jgr-ry/Astra-Archives/releases/latest"><img src="https://img.shields.io/badge/Download_for_Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows" height="44"></a>

<p>
<a href="#highlights">Highlights</a> ·
<a href="#install">Install</a> ·
<a href="#features">Every feature</a> ·
<a href="#privacy">Privacy</a> ·
<a href="#build">Build from source</a> ·
<a href="#contributing">Contributing</a>
</p>

</div>

---

**Astra Archives** brings your documents, spreadsheets, presentations and PDFs together in one app, each in its own tab. It opens and saves the formats you already use — `.docx`, `.xlsx`, `.csv`, `.pptx` and `.pdf` — and does all the work **on your PC**.

It is **free**, made by [JoseGR](https://github.com/jgr-ry) as part of the Astra family, for **Windows 10 and 11**. No account, no cloud, no subscription, no telemetry. The interface is **in Spanish** for now, and so are its formulas (`=SUMA`, `=BUSCARV`…).

> *One window for the whole office, and none of it leaves your PC.*

<a id="highlights"></a>

## ✨ Highlights

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/readme/documents.jpg" alt="Documents with real pages">
<h3>📝 Documents with real pages</h3>
What you see is <b>what prints and what the PDF shows</b>. Styles, tables, images, footnotes, comments, track changes and document comparison.
</td>
<td width="50%" valign="top">
<img src="docs/readme/sheets.jpg" alt="Spreadsheets that calculate">
<h3>📊 Spreadsheets that calculate</h3>
Its own engine with <b>142 functions</b>, Excel charts, tables, filters, validation and conditional formatting, in a grid built for large workbooks.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/readme/slides.jpg" alt="Presentations">
<h3>🎬 Presentations</h3>
Shapes, charts, themes, transitions and animations. Present full screen with a <b>presenter view</b>, or export to PDF and PNG.
</td>
<td width="50%" valign="top">
<img src="docs/readme/pdf.jpg" alt="A full PDF toolbox">
<h3>📕 A full PDF toolbox</h3>
Organise, merge, split, annotate, sign, fill in forms, protect and compare — with <b>OCR on your PC</b> and redaction that really removes the content.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/readme/templates.jpg" alt="Start from a template">
<h3>✨ Start from a template</h3>
Letters, reports, invoices, budgets, pitches: pick one and fill it in. Your recent files, favourites and folders are <b>one click or Ctrl K away</b>.
</td>
<td width="50%" valign="top">
<img src="docs/readme/dark.jpg" alt="Your work is safe">
<h3>🛟 Your work is safe</h3>
<b>Previous versions</b> on every save, automatic recovery copies, and a warning if another program changes the file. In light or dark.
</td>
</tr>
</table>

<a id="install"></a>

## 📥 Install

1. Download **`Astra-Archives-<version>-instalador.exe`** from the [latest release](https://github.com/jgr-ry/Astra-Archives/releases/latest).
2. Open it and choose the folder. It installs for your user only, without administrator.
3. Create something from the home screen, or drag a file onto the window.

> [!NOTE]
> The installer is not code-signed yet, so Windows SmartScreen may warn the first time: choose **More info → Run anyway**.

**Updates:** they install themselves, like in Astra. The app looks for new versions on GitHub at start and every 6 hours, downloads them in the background and installs them when you’re not using the PC, never with unsaved changes; then it reopens your files. You can turn that off in *Ajustes* (Ctrl ,). Installing Astra Archives does not take over your `.docx` or `.pdf` files.

<a id="features"></a>

## 🧭 Every feature

<details open>
<summary><b>The four editors</b></summary>

| What | What it does |
|---|---|
| **Documents** `.docx` | Styles, lists, tables, images, links, footnotes, table of contents, headers and footers, columns and sections; find and replace, comments with replies, track changes, comparison. |
| **Spreadsheets** `.xlsx` `.csv` | 142 functions, autofill, multi-column sort, filters, styled tables, drop-down validation, conditional formatting, charts, defined names, per-sheet printing. A CSV keeps its separator and number style. |
| **Presentations** `.pptx` | 23 shapes, rich text, images, tables and charts; smart guides, layers and groups; 8 themes, backgrounds, 16:9 or 4:3, transitions, animations and speaker notes. |
| **PDF** `.pdf` | Search, organise, merge and split, annotations, drawn or typed signature, forms, page numbers and watermark, OCR in Spanish and English, AES-256 password, redaction, compression, comparison, text and table extraction, batches. |

</details>

<details>
<summary><b>In every editor</b></summary>

| What | What it does |
|---|---|
| **Tabs** | Everything in one window, with a list when there are many. |
| **Safe saving** | A file is replaced only when the new one is complete, and the previous one is kept. |
| **Recovery** | Unsaved changes are offered back after an unexpected close. |
| **Export and print** | To PDF from documents, spreadsheets and presentations. |
| **Global search** | Files and actions with Ctrl K. |
| **Look** | Light, dark or like Windows, with your accent colour. |

</details>

<details>
<summary><b>Keyboard shortcuts</b></summary>

| Keys | Action |
|---|---|
| `Ctrl K` | Search files and actions |
| `Ctrl O` | Open |
| `Ctrl S` · `Ctrl Shift S` | Save · Save as |
| `Ctrl P` | Print |
| `Ctrl F` · `Ctrl H` | Find · Find and replace |
| `Ctrl W` · `Ctrl Shift T` | Close tab · Reopen it |
| `Ctrl Tab` | Next tab |
| `F1` | Every shortcut |

</details>

**Good to know.** Some elements made in Office, such as SmartArt or Word shapes, can’t be edited yet: the app warns you when it opens the file, so you can use *Guardar como* and keep the original. The existing text of a PDF can be covered or redacted, but not rewritten. The [user guide](docs/GUIA.md) covers everything (in Spanish).

<a id="privacy"></a>

## 🔒 Privacy

- **Everything is processed on your PC**, text recognition (OCR) included.
- **No account, no telemetry, no cloud.** The only connection is the one for updates, and you can turn it off.
- **Office macros and JavaScript inside PDFs are never run.**
- The app only opens the files and folders you choose.

<a id="build"></a>

## 🛠️ Build from source

You need: [Node.js](https://nodejs.org) 22 or later.

```sh
npm install          # dependencies, plus the pdf.js and OCR resources
npm run dev          # the app, with hot reload
npm test             # unit tests
npm run test:e2e     # builds and tests the real app (Playwright)
npm run typecheck    # type checking
npm run dist:win     # Windows installer, in release/
```

<details>
<summary><b>Project layout</b></summary>

```
src/core       formats, calculation engine, PDF and templates, with no interface
src/main       Electron main process: files, windows, updates
src/preload    the narrow bridge between both
src/renderer   the interface (React)
src/shared     types shared by all
tests/         unit tests and the real app end to end
docs/          guide, architecture, plan and one page per module
```

</details>

Documentation (in Spanish): [architecture and security](docs/ARQUITECTURA.md) · [plan](docs/PLAN.md) · [documents](docs/modulos/documentos.md) · [spreadsheets](docs/modulos/hojas.md) · [presentations](docs/modulos/presentaciones.md) · [PDF](docs/modulos/pdf.md).

<a id="contributing"></a>

## 🤝 Contributing

Bug reports and ideas are very welcome: open an [issue](https://github.com/jgr-ry/Astra-Archives/issues) and say which version you use, what you did and what you expected. The source is here to be read, but it is not open source, so please open an issue before writing any code.

If Astra Archives is useful to you, a ⭐ on the repository helps others find it.

## 📄 License

© 2026 JoseGR. All rights reserved. Astra Archives is **free to install and use**, for personal or professional work; its source code may not be copied or redistributed. See [LICENSE](LICENSE).

<div align="center">
<br>
<img src="build/icon.png" width="56" alt="">
<br>
<sub>Made with care by <a href="https://github.com/jgr-ry">JoseGR</a> · Part of the family of <a href="https://github.com/jgr-ry/Astra">Astra</a>. Word, Excel, PowerPoint and other names belong to their owners; Astra Archives is not affiliated with them.</sub>
</div>
