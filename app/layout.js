import { cookies } from "next/headers";
import { DEFAULT_THEME, normalizeTheme, THEME_COOKIE } from "@/lib/theme.js";
import { PlatformProvider } from "@/components/providers/PlatformProvider.js";
import "./globals.css";

export const metadata = {
  title: "NCC_DSA Platform",
  description: "Individual practice and Group competition on one platform.",
  openGraph: {
    title: "NCC_DSA Platform",
    description: "Individual practice and Group competition on one platform.",
  },
};

export default async function RootLayout({ children }) {
  // Next 15: cookies() is async.
  const store = await cookies();
  const theme = normalizeTheme(store.get(THEME_COOKIE)?.value ?? DEFAULT_THEME);
  return (
    <html lang="en" data-theme={theme}>
      <body className="antialiased font-sans">
        <PlatformProvider>{children}</PlatformProvider>
      </body>
    </html>
  );
}
