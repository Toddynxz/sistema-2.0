# Firebase do Arquivo Paranormal

O site continua hospedado no GitHub Pages. O Firebase fornece o login Google e a sincronização.

- Projeto: `arquivo-paranormal-77c4a`
- Firestore padrão: região `southamerica-east1` (São Paulo)
- Authentication: provedor Google ativado
- Domínio autorizado: `toddynxz.github.io`
- Arquivo local das regras: [`firestore.rules`](firestore.rules)

## Privacidade e sincronização

As fichas e as cópias privadas de campanhas ficam em `users/{uid}/...`. Cada usuário autenticado só pode ler e gravar os próprios documentos. Ao entrar pela primeira vez em um navegador com dados antigos, o site migra esses dados para a conta que entrou primeiro naquele navegador. Contas seguintes não recebem esses dados locais.

Uma campanha compartilhada tem um documento limitado ao nome, mestre e descrição. O link usa o ID aleatório do documento; apenas usuários autenticados que tenham esse link conseguem abrir esses dados. Cada participante tem um documento em `campaigns/{id}/members/{uid}` com apenas o nome exibido e o nome do personagem. A lista de nomes é sincronizada em tempo real.

As fichas completas ficam fora da lista de participantes. Cada jogador escolhe se autoriza o envio da ficha ao mestre ao entrar na campanha. Com autorização, a ficha é sincronizada em `campaigns/{id}/sharedSheets/{sheetId}`. As regras permitem que o dono da campanha (mestre) leia todas as fichas autorizadas; cada jogador só pode ler, atualizar ou remover a própria ficha compartilhada. Os demais participantes não conseguem listar nem ler as fichas dos outros. Desmarcar a autorização ou sair da campanha remove os dados compartilhados desse jogador.

Uma ficha só é publicada quando o dono clica em **Compartilhar ficha**. O documento `sharedAgents/{shareId}` contém a ficha completa e pode ser lido por usuários autenticados que tenham o link. O dono pode revogar o link. Cópias abertas pelo link recebem mudanças em tempo real; cada destinatário mantém uma cópia privada e pode desvinculá-la para editar independentemente. Fichas sem link ativo continuam privadas.

## Construtor de mapas

A aba **Mapas** cria mapas quadriculados persistentes em `maps/{mapId}`. Cada mapa guarda seu terreno em células compactas e seus objetos em uma lista limitada, em vez de armazenar imagens gigantes. O dono edita; convidados entram pelo link e só editam quando o mestre ativa **Permitir que convidados pintem e movam objetos**. As alterações são salvas no Firestore em tempo real, com controle de revisão para evitar sobrescrever uma versão concorrente sem aviso.

O editor tem 12 tipos de terreno com texturas desenhadas no canvas, 58 carimbos em categorias de natureza, construções, veículos, interior, horror e marcadores. Inclui pincel, preenchimento, linha, área, apagar, mover, girar e redimensionar objetos, marcadores de texto, névoa visual, medição por célula, grade, desfazer/refazer e exportação para PNG ou backup JSON. Tokens podem ser arrastados entre as células; o clique direito abre ações de lanterna e mira. Também permite regular a escuridão do cenário, adicionar tokens a partir de imagens PNG/JPG/WebP compactadas e ativar luz de lanterna em cone ou luz 360°; apontar o feixe é feito clicando ou arrastando até o local desejado. Para respeitar o limite de tamanho do Firestore, as imagens dos tokens têm limite individual de 30 KB e limite total aproximado de 420 KB por mapa. Se duas edições simultâneas entrarem em conflito, o rascunho local fica guardado para baixar ou aplicar manualmente sobre a versão atual. A névoa é apenas visual: os convidados com acesso ao mapa também recebem os dados das áreas cobertas.

## Soundboard temporário

Na aba **Soundpad**, o mestre cria uma sala de soundboard válida por oito horas e compartilha o link `?soundroom=...`. A pessoa que recebe o convite precisa entrar explicitamente para ouvir. Só o dono da sala consegue iniciar ou parar os sons; os participantes veem apenas os nomes da sala. O soundboard não usa microfone.

Os efeitos padrão agora são gravações reais servidas diretamente pelo Wikimedia Commons; cada faixa exibe o crédito e, quando necessário, um link para a licença. A biblioteca tem gravações de chuva e trovão, portas e ferrolhos, batidas, passos, batimento cardíaco, vento e fogo. O site não baixa nem armazena esses arquivos; a reprodução depende da disponibilidade do Commons e da conexão dos jogadores. O mestre também pode cadastrar um link de vídeo do YouTube: ele toca no player incorporado oficial, sem extrair nem baixar o áudio. O navegador pode bloquear o início automático; nesse caso, cada participante precisa apertar ▶ no player. Vídeos que não permitem incorporação não funcionam. Para outros serviços, use um link HTTPS direto para um arquivo de áudio; páginas de streaming não são arquivos reproduzíveis. Após oito horas, a sala bloqueia novas entradas e reproduções; o mestre também pode encerrá-la. A exclusão automática do documento expirado exigiria habilitar uma política TTL no Firestore. Consulte a [documentação oficial da API IFrame do YouTube](https://developers.google.com/youtube/iframe_api_reference) para as limitações de reprodução incorporada.

## Publicação

O `index.html` carrega os SDKs oficiais do Firebase pela CDN e contém a configuração pública do app Web. A chave de configuração do Firebase Web não é uma senha; as regras do Firestore protegem os dados.

O GitHub Pages não publica as regras do Firestore. Publique o conteúdo atualizado de `firestore.rules` na guia **Firestore → Regras** do Console Firebase; depois, envie `index.html` e `map-editor.js` ao GitHub Pages. As regras incluem salas do Soundpad e mapas: IDs de convite permitem abrir apenas o documento indicado, índices pessoais ficam privados e só o dono (ou convidados autorizados) pode alterar o mapa. Até publicar as regras, criação, entrada e sincronização dos mapas podem mostrar erro de permissão.

## Como compartilhar uma campanha

1. Mestre e jogadores entram no site com Google.
2. O mestre cria a campanha, clica em **Compartilhar** e envia o link.
3. O jogador abre a campanha, escolhe a própria ficha e decide se autoriza que o mestre veja a ficha completa.
4. A lista de participantes e as fichas autorizadas sincronizam em tempo real. Os demais jogadores continuam vendo apenas nomes.

Para compartilhar uma ficha com atualizações ao vivo, o dono abre a ficha e clica em **Compartilhar ficha**. O destinatário abre o link e entra com Google. Se o dono revogar o link, a cópia existente fica preservada, mas para de receber atualizações.
