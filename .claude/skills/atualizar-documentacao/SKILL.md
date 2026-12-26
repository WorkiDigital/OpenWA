---
name: atualizar-documentacao
description: Atualiza a documentação do sistema depois de mudanças no código. Use ao terminar uma alteração ou quando pedirem para atualizar ou sincronizar a documentação.
---

# Atualizar documentação
Adaptada de update-docs, de NeoLabHQ/context-engineering-kit (GPL-3.0).

1. Veja o que mudou (git status e git diff; sem alterações locais, o último commit).
2. Confira CLAUDE.md, README.md, PROJECT.md e docs/, incluindo os índices. Se o projeto usar, confira também banco, variáveis de ambiente, webhooks e integrações de WhatsApp.
3. Atualize só o que a mudança afetou, no estilo que já existe.
4. Confira nomes, caminhos, comandos e links contra o código. Rode os testes de documentação, se houver.
5. Nunca escreva senhas, chaves ou tokens. Não invente comportamento: pergunte.
6. Informe o que foi atualizado e o que ficou pendente.
