import { defineConfig, type Plugin } from 'vite'
import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from '@vitejs/plugin-react-swc'

/** Writes /sw.js, listing every file this build needs to open offline. */
function serviceWorker(): Plugin {
  return {
    name: "service-worker",
    apply: "build",
    generateBundle(_, bundle) {
      const root = path.resolve(__dirname, "public")
      const files = [
        ...Object.keys(bundle).filter((f) => f !== "index.html"),
        ...readdirSync(root, { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile() && !f.name.startsWith("."))
          .map((f) => path.relative(root, path.join(f.parentPath, f.name))),
      ].filter((f) => /\.(js|css|glb|svg|png|webmanifest)$/.test(f))
      // Files in public/ keep their names, so hash what's inside them too.
      const hash = createHash("sha256")
      hash.update(readFileSync(path.resolve(__dirname, "index.html")))
      for (const file of files.sort()) {
        hash.update(file)
        if (!bundle[file]) hash.update(readFileSync(path.join(root, file)))
      }
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: readFileSync(path.resolve(__dirname, "src/service-worker.js"), "utf8")
          .replace("__RELEASE__", hash.digest("hex").slice(0, 12))
          .replace('["__FILES__"]', JSON.stringify(files.map((f) => `/${f}`))),
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Split the heavy libraries into separate long-cacheable chunks so
        // app-code changes don't invalidate ~2MB of vendor code.
        manualChunks: {
          mapbox: ["mapbox-gl"],
          three: ["three"],
          react: ["react", "react-dom", "@tanstack/react-query"],
        },
      },
    },
  },
})
