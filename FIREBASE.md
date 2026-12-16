# Firebase do Arquivo Paranormal

O site continua hospedado no GitHub Pages. O Firebase fornece o login Google e a sincronização.

- Projeto: `arquivo-paranormal-77c4a`
- Firestore padrão: região `southamerica-east1` (São Paulo)
- Authentication: provedor Google ativado
- Domínio autorizado: `toddynxz.github.io`
- Regras publicadas: arquivo [`firestore.rules`](firestore.rules)

## Privacidade e sincronização

As fichas e as cópias privadas de campanhas ficam em `users/{uid}/...`. Cada usuário autenticado só pode ler e gravar os próprios documentos. Ao entrar pela primeira vez em um navegador com dados antigos, o site migra esses dados para a conta que entrou primeiro naquele navegador. Contas seguintes não recebem esses dados locais.

Uma campanha compartilhada tem um documento público limitado ao nome, mestre e descrição. Cada participante tem um documento em `campaigns/{id}/members/{uid}` com apenas o nome exibido e o nome do personagem. As fichas completas não entram nessa coleção. Os participantes autorizados recebem atualizações de nomes em tempo real.

## Publicação

O `index.html` carrega os SDKs oficiais do Firebase pela CDN e contém a configuração pública do app Web. A chave de configuração do Firebase Web não é uma senha; as regras do Firestore protegem os dados.

Para atualizar o site, publique `index.html` no GitHub Pages. O GitHub Pages não publica as regras do Firestore: quando as regras mudarem, publique o conteúdo de `firestore.rules` na guia **Firestore → Regras** do Console Firebase.

## Como compartilhar uma campanha

1. Mestre e jogadores entram no site com Google.
2. O mestre cria a campanha e envia o código de compartilhamento uma vez.
3. O jogador importa o código, escolhe a própria ficha na campanha e salva.
4. A lista de participantes passa a sincronizar sozinha entre as contas.
