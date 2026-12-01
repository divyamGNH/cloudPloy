export const themeKey = "cloudploy:theme:v1";

export type Theme = "light" | "dark";

// Apply the saved palette before the browser paints the page.
export const themeBootstrap = `
  try {
    if (localStorage.getItem(${JSON.stringify(themeKey)}) === "light") {
      document.documentElement.dataset.theme = "light";
    }
  } catch {}
`;
