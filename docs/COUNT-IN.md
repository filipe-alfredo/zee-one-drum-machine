# Count-in — Plano completo (metrônomo de contagem antes do Play)

> **Estado:** implementado na sessão atual (working tree), com este documento como spec de referência.
> Consolida as decisões de produto (Luciano), UX (Fabiana), técnico (Leticia) e testes (Giovanna).
> Toda a copy de UI citada está em inglês, conforme `AGENTS.md` §13. O texto corrido deste documento está em português.

## 1. Resumo e decisões fechadas

| Tema | Decisão |
|---|---|
| O que toca | 1 compasso de clicks antes do primeiro beat musical, só ao apertar Play a partir de parado |
| Quantidade de clicks | Numerador da time signature efetiva (ex.: 4/4 → 4 clicks: `one`, `two`, `three`, `four`) |
| Subdivisões / voz | Nenhuma. Sem subdivisões, sem voz/TTS |
| Acento | Primeiro click acentuado; restantes uniformes |
| Swing / humanize | Nunca aplicados aos clicks |
| Durante a contagem | Nenhum instrumento do pattern toca; o step 0 (downbeat) começa no beat seguinte ao último click |
| Repetição | Nunca se repete entre ciclos, rows ou itens de setlist — só no Play a partir de parado |
| Toggle | Global da app, atrás de `More`, sem botão novo na linha primária |
| Persistência | `localStorage`, **fora do workspace**, **default OFF** |
| Preview / export | Preview nunca dispara count-in; exports WAV/M4A/MP3/MIDI excluem clicks e o compasso de preparação |
| Áudio | Voz dedicada de click via WebAudio (sem asset), roteada pelo master gain, fora de mute/solo/volume de track |
| Mecanismo | Offset do `cycleStart` do SchedulerClock + clicks agendados como handles canceláveis; proibido injetar clicks nos eventos do ciclo |

## 2. Produto

### 2.1 Comportamento

- Ao apertar **Play** a partir de parado, com o toggle ligado, o motor toca **1 compasso completo de clicks** antes do primeiro beat musical.
- O número de clicks é o **numerador da time signature efetiva** no momento do Play (snapshot, ver §2.3):

  | Time signature efetiva | Clicks | Palavras (overlay) |
  |---|---|---|
  | 2/4 | 2 | `one`, `two` |
  | 3/4 | 3 | `one`, `two`, `three` |
  | 4/4 | 4 | `one`, `two`, `three`, `four` |
  | 5/4, 6/8, 7/8, 12/8, etc. | numerador (5, 6, 7, 12…) | `one` … `twelve` |

- O **primeiro click é acentuado** (beat 1); os demais são uniformes.
- **Sem subdivisões** (nada de semicolcheias/colcheias na contagem) e **sem voz/TTS** — o overlay mostra a palavra em texto, mas nenhum som de voz é sintetizado.
- **Sem swing nem humanize** nos clicks: os tempos são estritamente em grelha ao BPM próprio fixo do count-in (100 × 0,85).
- Durante a contagem, **nenhum instrumento do pattern/loop toca**. O step 0 (downbeat musical) começa exatamente **no beat seguinte ao último click** — ou seja, a contagem ocupa um compasso inteiro de antecedência, não um compasso sobreposto.
- A contagem acontece **uma única vez por Play a partir de parado**. Nunca se repete entre ciclos do loop, entre rows do arrangement, nem entre itens de uma setlist/performance que avancem automaticamente.

### 2.2 Fonte do BPM e da time signature (snapshot no Play)

O count-in tem **BPM próprio e fixo de 100 (× 0,85 → efetivo 85 BPM)**, em ambos os modos, independente do BPM do pattern ativo e das rows do loop. Só o numerador é fixado **no instante do Play** (snapshot) e não muda durante a execução já armada (§2.4).

| Modo | BPM da contagem | Numerador da contagem |
|---|---|---|
| Pattern mode | **BPM próprio fixo de 100 (× 0,85)** | Numerador da time signature do pattern ativo |
| Loop mode | **BPM próprio fixo de 100 (× 0,85)** | Numerador da time signature da **primeira linha audível** do loop |

- **Loop mode — "primeira linha audível":** a linha (row) cujo bloco tem o **menor `block.start`**; em empate, vence a **ordem das rows** (a que aparece primeiro na lista de rows). "Audível" significa que a linha tem pelo menos um evento que soaria (não está toda mutada/solada-fora — reutilizar a noção de audibilidade já usada pelo sequencer/loop). A seleção da linha só decide o numerador e o gate de audibilidade; o BPM vem sempre do valor próprio fixo.
- **Loop mode sem nenhum evento audível:** **não conta** — o Play entra direto (sem clicks, sem espera de um compasso).
- **Pattern mode com pattern vazio:** **conta na mesma**, usando o BPM próprio fixo e o numerador da time signature do pattern ativo. Um pattern vazio é uma escolha válida do utilizador; o count-in prepara a entrada.

### 2.3 Toggle, persistência e default

- Toggle **global da app** (não é por pattern, por workspace nem por kit).
- **Persistência local separada, fora do workspace:** `localStorage` com chave própria do count-in (ex.: `zeeone.countIn.enabled`). Não entra no ficheiro de workspace, não é exportado/partilhado com o projeto, e não é afetado por carregar/guardar workspaces.
- **Default OFF.** Primeira execução / utilizadores existentes: sem count-in, comportamento idêntico ao atual.
- O toggle **só vale a partir do próximo Play**: ligar/desligar durante playback ou durante a contagem **não altera a execução atual** (nem cancela uma contagem em curso, nem insere uma contagem a meio).

### 2.4 Interações e precedência

| Evento | Comportamento |
|---|---|
| Play repetido durante a contagem | **Ignorado** (o botão já é Stop durante a contagem, ver §3.3; mesmo que chegue por atalho de teclado, é no-op) |
| Stop durante a contagem | **Cancela imediatamente**: sem clicks restantes, sem início posterior do pattern. Estado volta a parado limpo |
| Play seguinte após Stop na contagem | Reinicia a contagem **completa** desde o click 1 (com novo snapshot) |
| Alternar o toggle durante playback/contagem | Sem efeito na execução atual; vale no próximo Play |
| Mudar BPM / time signature / pattern / loop durante a contagem | **Não altera o snapshot já armado**; vale no próximo Play/boot seguinte |
| Avanço automático (wrap de ciclo, troca de row, próximo item de setlist) | **Nunca dispara nova contagem** |

### 2.5 Preview e export

- **Preview** (preview de pattern no painel de patterns e preview do assistente de IA) **nunca dispara count-in**, mesmo com o toggle ligado. O preview é uma audição imediata, não um "Play a partir de parado" para tocar junto.
- **Exports WAV, M4A, MP3 e MIDI não incluem** os clicks nem o compasso de preparação — nem mesmo com o toggle ligado. A saída exportada deve ser **bit-equivalente** à saída sem count-in (mesma duração, mesmos eventos, mesmos tempos).

### 2.6 Não-escopo (fora deste MVP)

- Contagem de 2 (ou mais) compassos — fica como decisão futura (§8).
- Voz falada/TTS dos números.
- Toggle por pattern/workspace/kit.
- Reagendar clicks ao vivo quando BPM/TS mudam a meio da contagem ou do playback.
- Count-in incluído em exports.
- Click de subdivisão dentro do compasso de contagem.

## 3. UX

### 3.1 Princípios

- Sem botão novo na linha primária de transporte — o Play/Stop continua a ser o único ponto de entrada.
- Estado do toggle comunica-se por **texto** (`On`/`Off`) **e** `aria-pressed`, nunca só por cor.
- Durante a contagem, o utilizador vê **onde está** (número, palavra e posição no compasso) e que o pattern está "armado" a começar no próximo beat.
- Copy de UI integralmente em inglês (`AGENTS.md` §13).

### 3.2 Localização do toggle

Sem botão novo na linha primária. O toggle vive atrás do botão **More** existente.

#### Desktop / tablet (≥ 641px)

- Botão compacto estilo Live na **linha secundária expandida** do More, **depois de Groove e antes de Live** (`index.html` secção `toolbar-section--countin`; as tabs de texto `Edit/Groove/Live` ficam no DOM para mobile, mas o rótulo visual no desktop é este botão compacto).
- Conteúdo: ponto/dot + rótulo `Count-in`, com estado `aria-pressed="true|false"` e tinta/dot laranja quando ligado (classe `.is-on`), no mesmo padrão visual do Live. Não há texto `On`/`Off` visível no desktop; `aria-pressed` é a fonte de verdade (espelhado pelos toggles via `data-countin-toggle`).
- Quando ligado **e** o painel More está fechado, o botão **More** mostra um **ponto laranja** como indicativo persistente (`#moreCountInDot`). O ponto é apenas um indicador visual complementar; o estado continua legível pelo próprio toggle quando o painel abre.

#### Mobile (≤ 640px)

- Botão compacto estilo Live na aba **`Performance`** do painel More, **antes de Live**, na mesma linha `Count-in | Live | Tap | Cue` (pesos flexíveis 1 / 1 / 0,6 / 1,4; só o Tap é reduzido).
- Altura **44px**; gaps de 6px.
- Mesmo rótulo e semântica: `Count-in` + `aria-pressed`; o estado `On`/`Off` permanece no DOM (`.countin-state`) para sincronização JS, mas visualmente o estado lê-se pelo ponto/dot laranja + tinta (o texto `On`/`Off` não cabe na célula compacta).

### 3.3 Feedback durante a contagem

- **Overlay não-modal** de ecrã inteiro (viewport), com `position: fixed; inset: 0; z-index: 550`, ancorado no `document.body` (não no grid). Fundo escurecido + `backdrop-filter: blur(8px)`; `pointer-events: none` (nunca bloqueia cliques nem falha foco).
- Conteúdo, por click:
  - **Número grande** do beat atual (1…N) e **palavra inglesa** correspondente em minúsculas (`one`, `two`, `three`, `four`, `five`, `six`, `seven`, `eight`, `nine`, `ten`, `eleven`, `twelve`).
  - **Fileira de pontos** com um ponto por click do compasso: futuros ocos, atual preenchido e maior, passados esmaecidos.
  - Rótulo fixo **`Count-in`** no overlay.
- O overlay é criado/mostrado por `src/ui/grid.js` (`buildCountInOverlay` / `showCountInOverlay` / `hideCountInOverlay`) e estilizado em `styles/sequencer.css` (`.countin-overlay`).
- **Primeira coluna do step** (step 0) recebe um **outline "armed"** durante toda a contagem, **sem avançar** — indica que o downbeat musical entra no beat seguinte. O playhead não se move durante a contagem.
- O botão **Play vira Stop imediatamente** ao disparar a contagem (o utilizador pode cancelar a qualquer momento; ver §2.4).
- **BPM e Time Signature ficam desabilitados durante a contagem** (são o snapshot já armado; §2.2/§2.4). O **Stop fica sempre ativo**.
- **`prefers-reduced-motion`:** sem animação de entrada/saída do overlay nem pulso no número — apenas troca de estado.
- **Leitor de tela:** anuncia o início **uma única vez** via região de status visually-hidden (ex.: "Count-in, 4 beats"), sem anunciar cada beat. A região deve usar `aria-live="polite"` e não roubar foco.

### 3.4 Acessibilidade

- Foco visível em todos os estados (toggle, More, Play/Stop).
- Alvos de toque ≥ 44px em mobile (toggle do count-in incluído).
- Estado On/Off **nunca só por cor**: texto `On`/`Off` + `aria-pressed`; o ponto laranja do More é redundante, não a única indicação.
- Overlay decorativo para quem ouve; a informação essencial para leitor de tela é o anúncio único de início (§3.3).
- Sem scroll horizontal nem overflow novo em desktop/tablet/mobile quando o overlay está visível (§7).

### 3.5 Copy — inventário fechado (inglês)

| Onde | Texto exato |
|---|---|
| Toggle (desktop e mobile) | Rótulo `Count-in` + `aria-pressed` em ambos; texto de estado `On` / `Off` presente no DOM no toggle mobile (`.countin-state`), sem texto `On`/`Off` visível no desktop (estado por dot/tinta + `aria-pressed`) |
| Overlay — rótulo | `Count-in` |
| Overlay — palavras por beat | `one`, `two`, `three`, `four`, `five`, `six`, `seven`, `eight`, `nine`, `ten`, `eleven`, `twelve` |
| Anúncio (visually-hidden) | `Count-in, N beats` (N = numerador do snapshot) |
| Aba mobile do More | `Performance` (existente; o count-in entra antes de Live, estilo Live: dot + rótulo, 44px) |
| Botão existente | `More` (inalterado) |

## 4. Técnico

### 4.1 Mecanismo central: offset do ciclo, nunca clicks no ciclo

O SchedulerClock (`src/sequencer/clock.js`) marca o início do ciclo com `cycleStart` (linha 42: `cycleStart = getCurrentTime() + startDelaySec`) e agenda cada evento em `cycleStart + event.time` (linha 76). O count-in usa esse mesmo mecanismo:

1. No Play a partir de parado, calcula-se o plano de contagem (§4.3) e a sua duração total `totalSec = numerador × (60 / (100 × 0,85))`.
2. Arranca-se o clock com um **offset**: `startAt = now + startDelay + totalSec`, de modo que o primeiro ciclo musical (step 0) comece **exatamente no beat seguinte ao último click**. Equivalentemente: `cycleStart` inicial = instante do primeiro click + `totalSec`. O relógio do sequencer não precisa de conhecer a contagem — só de começar mais tarde.
3. Os clicks são agendados **uma única vez**, como eventos one-shot absolutos no `AudioContext` clock (`now + startDelay + i × beatSec`, i = 0…N−1), **guardados como handles canceláveis** no Sequencer (§4.4).
4. Os eventos do ciclo musical **não contêm clicks**: injetá-los nos eventos do ciclo faria cada volta do loop re-tocar a contagem e vazaria clicks para os exports — expressamente proibido.

Todos os tempos da contagem derivam do **relógio do `AudioContext`** (`audioContext.currentTime`), nunca de `setInterval`/`Date.now` como fonte de tempo de áudio (timers JS só acordam o scheduler, como já acontece hoje).

### 4.2 Voz dedicada de click (áudio)

- Click sintetizado via WebAudio — **sem asset de áudio**, sem sample novo.
- Dois timbres: **acentuado** (beat 1) e **uniforme** (restantes) — parâmetros propostos para implementação em `src/audio/audio-engine.js`/renderer de click: osc. curta (ex.: sine/triangle) com envelope rápido, frequência mais alta e ganho maior no acentuado. Valores finais são decisão de implementação+teste auditivo, não deste plano.
- Roteamento: **direto para o master gain** (`masterGain`, criado em `audio-engine.js`), para que o Master Volume controle a contagem.
- **Fora** de: mute/solo de track, volume de track, qualquer gain de instrumento. **Fora** de swing/humanize (a voz recebe o instante absoluto; não passa pela camada que aplica swing/humanize a eventos do pattern).

### 4.3 Helper puro do plano (snapshot)

Novo helper **puro e testável** (proposto em `src/sequencer/pattern.js`, ao lado das utilidades de pattern):

```
buildCountInPlan({ mode, patternBpm, patternBeatsPerBar, rows }) → plan | null
  pattern mode → { bpm: 100 (COUNT_IN_BPM), beats: patternBeatsPerBar, totalSec }
  loop mode    → bpm próprio fixo de 100 (× 0,85); beats da primeira linha audível; null se não houver evento audível
```

- Entrada: modo e os dados já resolvidos pelo caller (numerador/TS do pattern ativo, ou as rows do loop com a sua audibilidade). `patternBpm`/`row.bpm` mantêm-se aceites só por compatibilidade de API e são ignorados para o tempo.
- Saída: `null` (sem contagem: toggle OFF, ou loop sem evento audível) ou um plano imutável `{ bpm: 100, beats, beatSec = 60 / (100 × 0,85), totalSec = beats × beatSec, accents: [true, false, …] }`.
- **Sem swing/humanize**: o plano não recebe nem aplica esses parâmetros.
- O plano é calculado **uma vez, no Play**, e tratado como snapshot imutável durante execução (§2.4).

Regra da primeira linha audível (loop): entre as rows com pelo menos um evento audível, escolher a de **menor `block.start`**; empate → **menor índice na lista de rows**. O numerador vem dessa linha; o BPM é sempre o próprio fixo de 100 (× 0,85).

### 4.4 Cancelamento por handles

- Cada click agendado devolve um handle (o nó/fonte WebAudio agendada, ou um registo `{ id, source, time }` mantido pelo Sequencer).
- O Sequencer guarda a lista de handles da contagem em curso. **Stop** (e qualquer paragem do motor) **cancela todos os handles** — `source.stop()` imediato / desconexão — antes de qualquer outro passo. Cancelar é idempotente: Stop duplo ou Stop sem contagem não falha.
- Consequência: após Stop a meio, nenhum click soa e o pattern **não** começa "sozinho" depois (§2.4).

### 4.5 Mapa de impacto por ficheiro

| Ficheiro | Mudança |
|---|---|
| `src/sequencer/clock.js` | Aceitar um offset de arranque (`startAt`/`startOffsetSec`) aplicado ao `cycleStart` inicial em `start()`; sem offset, comportamento atual idêntico |
| `src/sequencer/sequencer.js` | Receber o plano no arranque, agendar clicks one-shot com handles, cancelar no Stop, expor estado "em contagem" ao controller; nunca incluir clicks em `getEvents()` do ciclo |
| `src/app/playback-controller.js` | Orquestrar: no Play a partir de parado, pedir o plano, decidir contagem vs. arranque direto, ligar/desligar UI (Play→Stop, bloquear BPM/TS), tratar Stop durante contagem |
| `src/audio/audio-engine.js` (+ renderer de click) | Voz dedicada `playClick(time, { accented })` sem asset, ligada ao `masterGain`, fora das cadeias de track/swing/humanize |
| `src/sequencer/pattern.js` | Helper puro `buildCountInPlan` (§4.3) + seleção da primeira linha audível |
| Estado local do toggle (novo, pequeno módulo/constante) | Chave `localStorage` própria, leitura com default OFF, escrita apenas no toggle; **não** tocar no workspace model |
| `src/ui/controls.js`, `index.html`, CSS (`styles/`) | Toggle `Count-in` atrás do More (botão compacto estilo Live na secondary row desktop, depois de Groove e antes de Live; botão compacto na aba `Performance` mobile, antes de Live), ponto laranja no More (`#moreCountInDot`), overlay + outline "armed" + estado disabled, media query `prefers-reduced-motion`, breakpoints ≥641px / ≤640px |
| `src/ui/grid.js` (overlay + armed step) | Montar o overlay não-modal de ecrã inteiro (`position:fixed; inset:0`, ancorado em `document.body`), fileira de pontos, outline "armed" na primeira coluna sem avançar o playhead; estado anunciado em `#countInStatus` (visually-hidden) |
| Exports (`src/audio/*-export.js`, `midi-export.js`) e preview | **Sem mudança funcional**: a garantia é por construção (offset + one-shot fora do ciclo), coberta por teste de equivalência (§6) |

> Nota de evidência: `clock.js:42/76`, `masterGain` em `audio-engine.js:68-70` e o botão More em `index.html:255` foram verificados no código atual. Nomes de API novos (`buildCountInPlan`, `playClick`, offset no clock) são **propostas deste plano**, não código existente.

### 4.6 Fluxo de arranque (resumo)

```
Play (parado) ─► toggle OFF ─────────────► arranque atual (sem offset)
              └► toggle ON ─► buildCountInPlan()
                                 ├─ null (loop sem audível) ─► arranque atual
                                 └─ plano ─► agendar N clicks (handles, AudioContext clock)
                                              cycleStart = primeiro click + totalSec
                                              downbeat no beat seguinte ao último click
Stop (a meio) ─► cancelar handles + parar clock ─► parado limpo
Wrap / troca de row / setlist ─► (sem contagem — offset só existe no arranque)
```

## 5. Implementação em etapas

Cada etapa é independentemente testável e reversível; a feature só fica visível ao utilizador na etapa 4.

1. **Helper puro + testes unitários** — `buildCountInPlan` em `pattern.js` e seleção da primeira linha audível. Sem tocar no áudio/UI. *Depende de:* nada.
2. **Voz do click** — renderer sintetizado em `audio-engine.js`, `playClick(time, { accented })` ligado ao master gain. *Depende de:* nada (paralelizável com 1).
3. **Clock/Sequencer** — offset de `cycleStart` no `SchedulerClock`, agendamento one-shot com handles canceláveis no Sequencer, cancelamento no Stop. *Depende de:* 1 e 2.
4. **Estado + UI + overlay** — toggle com persistência `localStorage` (default OFF), botão compacto no More (desktop secondary row + mobile Performance), ponto laranja no More, overlay full-viewport (body) com outline "armed" no step 0, Play↔Stop, disable de BPM/TS durante contagem, anúncio visually-hidden, `prefers-reduced-motion`. *Depende de:* 3 (contrato de estado "em contagem").
5. **Validação** — testes de integração (§6), smoke visual, regressão OFF. *Depende de:* 1–4.

Fora das etapas, por desenho: nenhum ficheiro de export muda; preview não ganha caminho de count-in.

## 6. Testes (Giovanna)

Test runner do projeto: Node built-in (`npm test` → `node --test "tests/*.test.js"`). Nenhum lint/typecheck está configurado (ver `AGENTS.md` §10) — não inventar esses gates.

### 6.1 Unitários do plano (helper puro)

- Assinaturas: 2/4→2, 3/4→3, 4/4→4, 6/8→6, 12/8→12 clicks.
- BPM extremos (min/max aceites pelo produto): `beatSec`/`totalSec` corretos, sem overflow de agendamento.
- Acento: exatamente o primeiro click acentuado; restantes uniformes.
- **Sem swing/humanize**: planos com swing/humanize ligados a montante são idênticos aos planos sem eles (o helper nem recebe esses parâmetros).
- Loop: primeira linha audível por menor `block.start`; empate resolvido pela ordem das rows; loop sem evento audível → `null`.
- Pattern vazio → plano válido com numerador/TS do pattern e BPM próprio fixo de 100 (× 0,85).
- Toggle OFF → `null`/sem plano.

### 6.2 Integração do sequencer com relógio fake

- Offset único: com contagem, o step 0 soa em `start + startDelay + totalSec`; sem contagem (OFF), soa em `start + startDelay` como hoje.
- Sem repetição no wrap: após o primeiro downbeat, o ciclo seguinte começa **sem** novo offset nem novos clicks.
- Stop no meio da contagem: zero clicks após o Stop, zero eventos musicais posteriores, estado parado limpo.
- Snapshot: mudar BPM/TS/pattern/loop durante a contagem não altera nem os instantes dos clicks restantes nem o instante do downbeat.
- Play repetido durante contagem é ignorado; Play seguinte reinicia a contagem completa.
- Nenhum evento de instrumento agendado dentro da janela de contagem.

### 6.3 Preview sem count-in

- Preview de pattern e preview do assistente com toggle ON: arranque imediato, zero clicks, zero offset.

### 6.4 Exports bit-equivalentes

- WAV/M4A/MP3/MIDI renderizados com toggle ON são **bit-equivalentes** (ou, para formatos com metadados não deterministas, iguais nos eventos/tempos — critério a fixar no teste) aos renderizados com toggle OFF: mesma duração, sem compasso de preparação, sem clicks.

### 6.5 Smoke visual (1 browser — `AGENTS.md` §14)

- Um único browser Edge/Chrome serializado; **antes** de lançar: inventário de processos de browser criados pelo agente (perfis temporários `zeeone-cdp-*`/`fab-edge-*`, portas CDP/debug) e limpeza/reutilização do que existir — nunca lançar por cima.
- Registar PIDs/portas de tudo o que for arrancado; no fim, terminar as árvores completas e **verificar zero restantes**, reportando PIDs mortos e contagem restante. Se zero não puder ser verificado: parar, reportar PIDs/portas exatos, não lançar mais nada.
- Nunca terminar processos do browser normal do utilizador.
- Cenários: desktop ≥641px (botão compacto estilo Live na secondary row, depois de Groove e antes de Live; ponto laranja no More com painel fechado), mobile ≤640px (botão compacto na aba `Performance` antes de Live, 44px, Tap reduzido para caber Count-in | Live | Tap | Cue na mesma linha), overlay durante contagem (número/palavra/pontos, outline "armed" sem avançar, Play→Stop, BPM/TS disabled, Stop ativo), `prefers-reduced-motion` sem animação.
- Ollama: não aplicável e **não arrancar** (§12) — testes usam mocks/cliente fake.

## 7. Critérios de aceite

1. **OFF = regressão zero:** com o toggle desligado (incluindo primeira execução, sem chave em `localStorage`), Play, preview e exports comportam-se exatamente como hoje.
2. **ON = contagem exata por TS/BPM próprio:** ao Play a partir de parado, soam exatamente `numerador` clicks, uniformes ao BPM próprio fixo de 100 (× 0,85), primeiro acentuado, sem subdivisões, sem swing/humanize; nenhum instrumento toca durante a contagem; o step 0 entra no beat seguinte ao último click.
3. **Loop = numerador da primeira linha, BPM próprio:** em loop mode, o BPM é sempre o próprio fixo de 100 (× 0,85) e o numerador vem da primeira linha audível (menor `block.start`, empate pela ordem das rows); loop sem evento audível não conta; pattern mode conta mesmo com pattern vazio.
4. **Uma vez só:** a contagem nunca se repete em wraps de ciclo, trocas de row nem avanços de setlist.
5. **Stop cancela:** Stop durante a contagem cala tudo imediatamente, sem início posterior; o Play seguinte reinicia a contagem completa; Play repetido durante a contagem é ignorado; mudanças de BPM/TS/pattern/loop durante a contagem não alteram o snapshot.
6. **Persistência fora do workspace:** o estado sobrevive a reloads via `localStorage`, está ausente de workspaces guardados/exportados, e o default é OFF.
7. **Preview e exports limpos:** preview nunca dispara count-in; WAV/M4A/MP3/MIDI com ON são equivalentes aos de OFF, sem clicks nem compasso de preparação.
8. **Áudio correto:** clicks pelo master gain (Master Volume controla) e fora de mute/solo/volume de track e de swing/humanize; tempos no relógio do `AudioContext`.
9. **UX sem overflow:** desktop/tablet e mobile sem overflow horizontal novo; toggle `>=44px` em mobile; estado sempre em texto + `aria-pressed`; foco visível; overlay não-modal com `pointer-events:none`; `prefers-reduced-motion` sem animação; anúncio de leitor de tela uma única vez.
10. **Sem processos órfãos:** smoke com 1 browser serializado, PIDs/portas registados, zero browser processes do agente restantes no fim (§14).

## 8. Riscos e decisões futuras (fora do MVP)

| Item | Nota |
|---|---|
| 2 compassos de contagem | Opção futura (`Count-in: 1 bar / 2 bars`); o helper já modela `beats × compassos`, mas o MVP fixa 1 |
| Voz falada (TTS) | Descartado no MVP (custo/qualidade/idioma); o overlay em texto já dá o "one two three four" visual |
| Toggle por pattern/workspace | O MVP é global; por-pattern exigiria persistência no workspace e resolveria a chave separada — decisão de produto futura |
| Reagendar ao vivo | Mudanças a meio da contagem/playback não reagendam (snapshot); reagendamento ao vivo é item futuro, se o feedback o justificar |
| Count-in em exports | Explicitamente fora: exportar a contagem seria um formato/opt-in próprio, nunca o default |
| Click audível vs. comportamento do relógio | Risco: buffers de lookahead (`scheduleAheadSec` atual de 0.12s) podem agendar o primeiro downbeat perto do último click em BPMs extremos — mitigado pelo offset absoluto no `AudioContext` clock e coberto pelo teste §6.2 com BPM extremos |
| Audibilidade no loop | Risco: linhas com blocos mas sem eventos audíveis (mute/solo) — mitigado reutilizando a noção de audibilidade do sequencer e o teste de empate/ausência em §6.1/§6.3 |
| Sessões antigas sem chave | Default OFF garante que ninguém recebe a feature "de surpresa"; risco residual nulo |
