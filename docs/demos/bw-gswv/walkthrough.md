# bw-gswv: form controls follow the VS Code theme

Every webview that includes the shared stylesheet (`src/views/html.ts` `FORM_STYLE`, in `PANEL_STYLE` and `TOKEN_STYLE`) now draws radios and checkboxes with `accent-color: var(--vscode-focusBorder)` and the theme's `color-scheme`, and text inputs, textareas and selects with the `--vscode-input-*` colours. Before, they were the browser defaults: white against a dark theme.

Captured by `npm run demo:form-baseline` in a downloaded VS Code with its default dark theme. Each "Measured" line is read from the webview's own DOM (`getComputedStyle`) at the moment of the screenshot, and the run fails if a control is still the browser default.

## 1. The Issues list

"Beadweaver: Open Issues List", unchanged except for the stylesheet: the status filter checkboxes are drawn dark with the theme accent, and the search box takes the input colours.

Measured: 1 radio/checkbox control(s): color-scheme dark, accent-color rgb(0, 120, 212); 1 field(s): background rgb(49, 49, 49).

![The Issues list](screenshots/01-issues-list.png)

## 2. The ask form

A single-select question (radios) and a multi-select one (checkboxes), each with its Other field: no white circles, squares or boxes.

Measured: 5 radio/checkbox control(s): color-scheme dark, accent-color rgb(0, 120, 212); 2 field(s): background rgb(49, 49, 49).

![The ask form](screenshots/02-ask-form.png)

## 3. The permission form

The preselected choice shows the checked radio in the theme accent; the session-prefix field takes the input colours.

Measured: 3 radio/checkbox control(s): color-scheme dark, accent-color rgb(0, 120, 212); 1 field(s): background rgb(49, 49, 49).

![The permission form](screenshots/03-permission-form.png)

## 4. The decision screen

The decision screen's own copies of these rules are gone; it gets the same result from the shared baseline.

Measured: 6 radio/checkbox control(s): color-scheme dark, accent-color rgb(0, 120, 212); 2 field(s): background rgb(49, 49, 49).

![The decision screen](screenshots/04-decision-screen.png)
