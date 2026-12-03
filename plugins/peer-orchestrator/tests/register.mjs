import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("./") && specifier.endsWith(".js") && context.parentURL) {
      const url = new URL(specifier.slice(0, -3) + ".ts", context.parentURL)
      if (url.protocol === "file:" && existsSync(fileURLToPath(url))) {
        return nextResolve(url.href, context)
      }
    }
    return nextResolve(specifier, context)
  },
})
