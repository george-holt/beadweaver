# bw-jvfv: shared webview buttons follow the theme

The decision screen's buttons (a simple webview using `TOKEN_STYLE`, `src/views/html.ts`) now draw `1px solid var(--vscode-button-border, transparent)` and show a `1px` `--vscode-focusBorder` outline on keyboard focus. Before: `border: 0` and no focus rule.

Captured by `npm run demo:button-theme` in a downloaded VS Code. Each "Measured" line is read from the webview's own DOM at the moment of the screenshot, and the run fails if the border is not the theme's, or a focused button shows no outline.

**For the human at Merge:** judge that the border (where the theme defines one, e.g. Dark Modern and High Contrast) and the focus ring are visible in each theme.

## 1. Dark Modern, unfocused

Measured: Merge button border rgba(255, 255, 255, 0.1) 0.666667px solid (theme --vscode-button-border resolves to rgba(255, 255, 255, 0.1)); :focus-visible false; outline none 2.66667px rgb(255, 255, 255).

![Dark Modern, unfocused](screenshots/dark-modern-unfocused.png)

## 2. Dark Modern, keyboard-focused

Measured: Merge button border rgba(255, 255, 255, 0.1) 0.666667px solid (theme --vscode-button-border resolves to rgba(255, 255, 255, 0.1)); :focus-visible true; outline solid 0.666667px rgb(0, 120, 212).

![Dark Modern, keyboard-focused](screenshots/dark-modern-focused.png)

## 3. Light Modern, unfocused

Measured: Merge button border rgba(0, 0, 0, 0.1) 0.666667px solid (theme --vscode-button-border resolves to rgba(0, 0, 0, 0.1)); :focus-visible false; outline none 2.66667px rgb(255, 255, 255).

![Light Modern, unfocused](screenshots/light-modern-unfocused.png)

## 4. Light Modern, keyboard-focused

Measured: Merge button border rgba(0, 0, 0, 0.1) 0.666667px solid (theme --vscode-button-border resolves to rgba(0, 0, 0, 0.1)); :focus-visible true; outline solid 0.666667px rgb(0, 95, 184).

![Light Modern, keyboard-focused](screenshots/light-modern-focused.png)

## 5. Default High Contrast, unfocused

Measured: Merge button border rgb(111, 195, 223) 0.666667px solid (theme --vscode-button-border resolves to rgb(111, 195, 223)); :focus-visible false; outline none 2.66667px rgb(255, 255, 255).

![Default High Contrast, unfocused](screenshots/high-contrast-dark-unfocused.png)

## 6. Default High Contrast, keyboard-focused

Measured: Merge button border rgb(111, 195, 223) 0.666667px solid (theme --vscode-button-border resolves to rgb(111, 195, 223)); :focus-visible true; outline solid 0.666667px rgb(243, 133, 24).

![Default High Contrast, keyboard-focused](screenshots/high-contrast-dark-focused.png)
