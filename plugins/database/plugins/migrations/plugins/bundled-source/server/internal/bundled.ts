import {
  migrationsFrom,
  type Migration,
} from "@plugins/database/plugins/migrations/server";

/**
 * The committed migration history, inlined into the bundle as text by the
 * bundler that builds a browser host (vite rewrites `import.meta.glob` with
 * `?raw` wherever it is written). Its parent's `data/`, read by path because it
 * is data, not a barrel: the browser host's address hashes every file the build
 * loaded, these included. Bun (1.5+) expands the same glob at run time.
 * Inside a function, not at module scope, so importing the barrel (docgen
 * imports every server barrel) reads no file.
 */
export function bundledMigrations(): Migration[] {
  const files = import.meta.glob<string>("../../../../data/*.sql", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  return migrationsFrom(
    Object.entries(files).map(([path, sqlText]) => ({
      file: path.slice(path.lastIndexOf("/") + 1),
      sqlText,
    })),
  );
}
