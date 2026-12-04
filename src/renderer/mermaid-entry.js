/**
 * Mermaid, bundled on its own and loaded on demand by diagram.js.
 *
 * It publishes the module on `window.__mdvMermaid`; everything that needs Mermaid
 * waits for that instead of importing it, which keeps the app bundle small enough
 * to parse immediately at start-up.
 */
import mermaid from 'mermaid'

window.__mdvMermaid = mermaid
