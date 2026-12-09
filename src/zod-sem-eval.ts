import { z } from "zod";

// Sem a validação compilada do Zod: a sonda dela (new Function) vira violação de CSP (script-src 'self', public/_headers).
// Vale para os esquemas criados depois deste módulo; por isso o main.tsx o importa primeiro.
z.config({ jitless: true });
