# IRL Mapping Workspace

This standalone Vite and React app runs the JavaScript mapping generator in a
browser worker. Select an ALS export, an IRL mapping reference, and a DEL
reference. One run produces the CDMS workbook, IRL Mapping ZIP, and study report.
The study ID comes from the ALS. Download each output individually or use
**Download all** for a ZIP with all three. Study files stay in the browser.

The ALS export can be a workbook, XML file, or a ZIP containing one ALS export.

The IRL reference can be the Excel workbook or a UTF-8 CSV export of its
`CRFs 1 to 1 mapping` tab. Include `IRL domain` and either `FormID` or `CRF names`.
The app matches `FormID` to the ALS Forms tab's `OID` first, then uses `CRF names`
and `DraftFormName` when the ID is blank or unmatched. Include the study's
applicability column if it is in the source workbook.

## Run locally

Use Node.js 22.12 or later. From this folder, run:

```bash
npm ci
npm run dev
```

For deployment, run `npm run build` and serve `dist/` with static hosting. Use
`npm run preview` to check the build locally.

The rules and workbook exporters are in `src/mapping/`. The command-line
generator elsewhere in the repository is the reference for mapping behavior.
