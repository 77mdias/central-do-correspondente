import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // o mesmo "@" do vite.config.ts, para os testes de componente importarem as telas
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    // 4 na máquina de dev: menos RAM quando há vários agentes. No CI, o padrão do Vitest.
    maxWorkers: process.env.CI ? undefined : 4,
    globals: true,
    passWithNoTests: true,
    // o cenário dos testes de banco recria tudo; sob carga passa de 10 s, e um hook vencido deixa o próximo cenário colidir
    hookTimeout: 30_000,
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.test.ts", "src/**/*.test.tsx", "worker/**/*.test.ts", "scripts/**/*.test.ts"] } },
      { extends: true, test: { name: "db", include: ["tests/db/**/*.test.ts"], fileParallelism: false, globalSetup: ["tests/db/global-setup.ts"] } },
      { extends: true, test: { name: "worker", include: ["tests/worker/**/*.test.ts"], fileParallelism: false, globalSetup: ["tests/db/global-setup.ts"] } },
    ],
  },
});
