# bw-xmcn: decision options look like buttons

The "Your call" options draw `1px solid var(--vscode-button-border, var(--vscode-panel-border, ...))`, darken on hover, show a `--vscode-focusBorder` ring on keyboard focus and end in a chevron. Before: no edge, so in a theme whose secondary button is close to the editor background they read as a paragraph.

Captured by `npm run demo:decision-options` in a downloaded VS Code. Each "Measured" line is read from the webview's DOM at the moment of the screenshot; the run fails if the border is transparent or a focused option shows no outline.

**For the human at Merge:** judge that each option is recognisably a button without hovering, in each theme.

## 1. Dark Modern, unfocused

Measured: first option border rgba(255, 255, 255, 0.1) 0.666667px solid; :focus-visible false; outline none 2.66667px rgb(204, 204, 204).

![Dark Modern, unfocused](screenshots/dark-modern-unfocused.png)

## 2. Dark Modern, keyboard-focused

Measured: first option border rgba(255, 255, 255, 0.1) 0.666667px solid; :focus-visible true; outline solid 0.666667px rgb(0, 120, 212).

![Dark Modern, keyboard-focused](screenshots/dark-modern-focused.png)

## 3. Light Modern, unfocused

Measured: first option border rgba(0, 0, 0, 0.1) 0.666667px solid; :focus-visible false; outline none 2.66667px rgb(59, 59, 59).

![Light Modern, unfocused](screenshots/light-modern-unfocused.png)

## 4. Light Modern, keyboard-focused

Measured: first option border rgba(0, 0, 0, 0.1) 0.666667px solid; :focus-visible true; outline solid 0.666667px rgb(0, 95, 184).

![Light Modern, keyboard-focused](screenshots/light-modern-focused.png)

## 5. Default High Contrast, unfocused

Measured: first option border rgb(111, 195, 223) 0.666667px solid; :focus-visible false; outline none 2.66667px rgb(255, 255, 255).

![Default High Contrast, unfocused](screenshots/high-contrast-dark-unfocused.png)

## 6. Default High Contrast, keyboard-focused

Measured: first option border rgb(111, 195, 223) 0.666667px solid; :focus-visible true; outline solid 0.666667px rgb(243, 133, 24).

![Default High Contrast, keyboard-focused](screenshots/high-contrast-dark-focused.png)
