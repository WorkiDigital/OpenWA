# CLAUDE.md

Instruções para quem (pessoa ou IA) altera este repositório.

Este é o **Zappro**, fork da Worki do OpenWA (gateway de WhatsApp: NestJS + React/Vite, motor Baileys).
Contexto do produto em [PROJECT.md](PROJECT.md); o que mudou no fork em
[docs/34-zappro-mudancas.md](docs/34-zappro-mudancas.md).

## Regras

- A cada alteração, antes do commit, atualize no mesmo commit o que ela afetar em `CLAUDE.md`,
  `README.md`, `PROJECT.md` ou `docs/`, e avise o que foi atualizado.
  O roteiro está em `.claude/skills/atualizar-documentacao/SKILL.md`.
- Ao mudar uma rota, rode `npm run openapi:export` e `node scripts/generate-docs-reference.mjs`, e
  atualize os guias da página pública `/docs` (`dashboard/src/docs/`).
- Nunca coloque senhas, chaves ou tokens na documentação nem no código.
- O nome visível é Zappro; repositório, serviços, URLs e cabeçalhos continuam `openwa` / `X-OpenWA-*`.
- `main` é produção. `ligacoes-teste` é o ambiente de teste, com itens experimentais: **não faça merge
  dela na `main`**; leve para produção só o que foi aprovado (cherry-pick).
- Publicar em produção só com aprovação do dono.

## Verificação

```bash
npx jest <arquivos afetados>
npx tsc --noEmit -p tsconfig.json
cd dashboard && npm run build && npm test
```

Há falhas antigas em alguns testes do painel e um erro de tipo em `session.service.spec.ts`; compare
com o estado anterior antes de atribuir uma falha à sua mudança.

## Deploy (EasyPanel, projeto `servidor-form-track`)

- `openwa` = produção (`main`); `openwa-teste` = teste (`ligacoes-teste`). O deploy é manual.
- Espere `/api/health` responder 200 antes de avisar que está no ar.
- No teste, a sessão precisa ser iniciada de novo depois de cada deploy.
