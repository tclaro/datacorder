# 📼 Datacorder: texto por som

<img src="Datacorder.jpg" alt="Gravador Gradiente Data Corder DR-1, do MSX Expert, com a caixa original" width="280" align="right">

Nos anos 80, quem tinha um MSX carregava programas de uma **fita cassete**: os dados eram som, e o gravador da foto, um Gradiente Data Corder DR-1, fazia a ponte.

Este projeto traz a ideia de volta como demonstração de envio de dados por som. Um aparelho **toca** um texto no alto-falante, e os outros **escutam** e remontam a mensagem. Sem pareamento, sem conta e, depois da primeira visita, sem internet.

### ▶ [Abrir no navegador](https://tclaro.github.io/datacorder/)

<br clear="right">

## Como usar

1. Abra a página no computador e no celular.
2. No celular, toque em **Receber** e autorize o microfone.
3. No computador, escreva o texto, escolha o modo e clique em **Transmitir**.

O receptor reconhece o modo sozinho e limpa a tela a cada nova transmissão.

> [!TIP]
> Para usar sem internet, abra a página uma vez conectado. Ela fica guardada no aparelho.

## Modos

| Modo | Velocidade | Quando usar |
|---|---|---|
| Audível rápido | ~15 bytes/s | No dia a dia |
| Audível robusto | ~10 bytes/s | Ambiente cheio ou barulhento |
| Ultrassom | ~15 bytes/s | Quase inaudível; depende do alto-falante |
| **Ultra-lento** | **1 byte/s** | **Para ver a modulação acontecendo** |

## O modo ultra-lento

<img src="docs/ultra-lento.png" alt="Tela do receptor: a onda sonora, o sinal convertido em zeros e uns, o texto chegando e os bytes" width="260" align="right">

Vai um bit de cada vez, em dois tons:

- **1200 Hz** é `0`: a onda se alarga
- **2400 Hz** é `1`: a onda se aperta

São as mesmas frequências do padrão Kansas City e das fitas do MSX. A diferença é a pressa: aqui cada bit dura 1/8 de segundo, para dar tempo de ver e ouvir.

Na tela de quem recebe aparecem a onda, o sinal convertido em zeros e uns, cada byte se completando e, por fim, a letra.

**Experimente:** transmita `pao` e depois `pão`. A segunda leva um segundo a mais, porque em UTF-8 o `ã` ocupa 2 bytes.

<br clear="right">

## Como funciona

**Modos rápidos.** O texto é cortado em pacotes de até 100 bytes, e a [ggwave](https://github.com/ggerganov/ggwave) transforma cada um em seis tons simultâneos. Cada tom vale 4 bits, então os dados chegam de 3 em 3 bytes.

```
TS|k3nc4n|1/2|Olá, mundo!
   │      │   └ texto
   │      └ pacote 1 de 2
   └ código da transmissão (2) + resumo do texto (4)
```

- A correção de erros Reed-Solomon conserta trechos mal ouvidos.
- Não há canal de volta para pedir reenvio. Por isso existe o **carrossel**: a mensagem se repete, e quem perdeu um pacote pega na volta seguinte.
- O texto aparece em **azul** enquanto é lido ao vivo e fica **branco** quando o pacote é confirmado.

**Modo ultra-lento.** Tem modulação própria:

```
[sinal de início: 1 s] [tamanho: 1 byte] [texto: até 255 bytes] [CRC-8: 1 byte]
```

O CRC percebe erros, mas não os corrige.

## Rodar no seu computador

Não há nada para instalar ou compilar. Basta um servidor local, porque o navegador só libera o microfone em `https` ou `localhost`:

```bash
python -m http.server 8123
```

Depois, abra <http://localhost:8123>.

Os testes precisam só do Node. Eles geram o áudio e o decodificam com ruído, eco e placas de som diferentes:

```bash
node tests/live-decoder.test.js
node tests/slow-mode.test.js
```

| Arquivo | O que faz |
|---|---|
| `index.html` | A página: envio, recepção e gráficos |
| `live-decoder.js` | Lê os modos rápidos ao vivo, enquanto o som toca |
| `slow-mode.js` | Codifica e decodifica o modo ultra-lento |
| `sw.js` | Guarda a página para uso sem internet |
| `vendor/` | ggwave 0.4.0 |

## Créditos

- [ggwave](https://github.com/ggerganov/ggwave), de Georgi Gerganov, sob [licença MIT](vendor/ggwave-LICENSE.txt).
- Gradiente e MSX são marcas de seus donos. Este projeto é educacional e não tem ligação com eles.

## Licença

O código está sob a [licença MIT](LICENSE): use, modifique e compartilhe à vontade, mantendo o aviso de copyright. A foto do gravador não faz parte dela.
