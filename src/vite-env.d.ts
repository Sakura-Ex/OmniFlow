/// <reference types="vite/client" />

/** Backend origin injected by the build environment. */
interface ImportMetaEnv {
  readonly VITE_BACKEND_URL?: string
}

/** Build-time environment exposed to the application. */
interface ImportMeta {
  readonly env: ImportMetaEnv
}
