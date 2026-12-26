# PROJECT.md — Zappro

Gateway de WhatsApp próprio da Worki Digital, com painel, baseado no OpenWA (licença MIT).
A intenção é vendê-lo como plataforma.

## Ambientes

| Ambiente | Branch | Serviço EasyPanel |
| --- | --- | --- |
| Produção | `main` | `openwa` |
| Teste | `ligacoes-teste` | `openwa-teste` |

## Estado (26/12/2026)

- Em produção: OpenWA 0.41.5, painel reorganizado, nome Zappro, lista, cartão Pix (API).
- Validado no teste (iPhone): botões de resposta, link, ligar e copiar; toques chegando no webhook.
- Experimental no teste: ligação de voz pelo painel, com microfone e gravação.

Detalhes, limitações e pendências: [docs/34-zappro-mudancas.md](docs/34-zappro-mudancas.md).

## Onde fica cada coisa

| Parte | Pasta |
| --- | --- |
| API | `src/modules/` |
| Motor WhatsApp (botões, lista, Pix) | `src/engine/adapters/` |
| Painel | `dashboard/src/` |
| Documentação | `docs/` |

## Avisos

Botões, lista, Pix e ligação usam recursos não oficiais do WhatsApp: podem parar de funcionar e há
risco de bloqueio do número.
