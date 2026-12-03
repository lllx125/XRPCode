import { RootProvider } from "fumadocs-ui/provider/react-router";
import { I18nextProvider } from "react-i18next";
import { isRouteErrorResponse, Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";
import type { ReactNode } from "react";
import SearchDialog from "@/docs/SearchDialog";
import i18n from "@/site/i18n";
import { ThemeProvider } from "@/site/theme";
import NotFound from "./routes/not-found";
import "../app.css";

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={i18n.language || "en"} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>XRPCode</title>
        <meta name="description" content="Code, control and chat with your XRP robot from the browser." />
        <link rel="icon" type="image/svg+xml" href="/icon.svg" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function Root() {
  return (
    <I18nextProvider i18n={i18n}>
      <ThemeProvider>
        {/* fumadocs' own theme switching is off; our ThemeProvider sets the `dark` class. */}
        <RootProvider theme={{ enabled: false }} search={{ SearchDialog }}>
          <Outlet />
        </RootProvider>
      </ThemeProvider>
    </I18nextProvider>
  );
}

export function ErrorBoundary({ error }: { error: unknown }) {
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFound />;
  const message = error instanceof Error ? error.message : "Unexpected error";
  return (
    <main className="p-8">
      <h1 className="text-xl font-semibold">{message}</h1>
      {import.meta.env.DEV && error instanceof Error && <pre className="mt-4 overflow-auto text-xs">{error.stack}</pre>}
    </main>
  );
}
