# BIMař IFC Viewer

View, measure and check IFC models in the browser. The model is processed locally and is **never uploaded**.

**Live version:** https://bimar.cz/ifc-viewer/

> Status: preview. The user interface is currently in Czech; an English translation is on the roadmap.

![The viewer showing the synthetic reference house](docs/screenshot.jpg)

## Features
- 3D view of one or several IFC models
- Distance, length, area and angle measurement
- Sections, hide, isolate and transparency
- Element properties and grouped tables
- Clash detection with BCF 2.1 export and HTML/CSV reports
- Export to CSV, JSON, OBJ, GLB and PNG

## Run it locally
The viewer is a static site with no build step. Serve the folder over HTTP:

```bash
python -m http.server 8000
```

Open http://localhost:8000/ and load `sample/reference-house.ifc`.

## Tests
Requires Node.js 22+.

```bash
node --test tests/*.test.mjs
```

Tests that load a real IFC file also need the `web-ifc@0.0.81` package: set `WEBIFC_DIR` to its folder. Without it they are skipped.

## Known limitations
- Large models may be slow or run out of browser memory.
- Clash results need review by the designer.

## License
MIT, see [LICENSE](LICENSE). Bundled libraries keep their own licenses, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Made by [Michal Kochtík](https://github.com/hrozinka), [BIMař](https://bimar.cz). Drawings in DWG/DXF: [BIMař Web CAD Viewer](https://github.com/hrozinka/bimar-web-cad-viewer).
