#!/usr/bin/env bash
# Mesure la consommation de Daily (Ollama) sur le serveur : repos puis réponses.
# Usage : cd ~/bot-elo && sudo bash scripts/conso.sh
# (sudo pour lire la conso processeur via RAPL ; sans, seule la carte est mesurée)
# Réglages : N=5 IDLE_S=30 PRICE=0.20 REPLIES_PER_DAY=20 EFF=0.85 AUTHOR=Azene
set -u
export LC_ALL=C.UTF-8   # sinon printf attend « 20,7 » en locale française
cd "$(dirname "$0")/.."

envval() { grep -m1 "^$1=" .env 2>/dev/null | cut -d= -f2- | tr -d "\"'\r"; }
URL=${OLLAMA_URL:-$(envval OLLAMA_URL)}; URL=${URL:-http://127.0.0.1:11434}
MODEL=${MODEL:-$(envval OLLAMA_MODEL)}; MODEL=${MODEL:-gemma4:12b}
N=${N:-5} IDLE_S=${IDLE_S:-30} PRICE=${PRICE:-0.20} REPLIES_PER_DAY=${REPLIES_PER_DAY:-20}
EFF=${EFF:-0.85}   # rendement de l'alim : le capteur mesure le composant, pas la prise
AUTHOR=${AUTHOR:-Azene}

# Capteur amdgpu (µW). ponytail: puce seule sur Polaris (RX 580), la mémoire n'est pas comptée.
GPU=$(ls /sys/class/drm/card*/device/hwmon/hwmon*/power1_average /sys/class/drm/card*/device/hwmon/hwmon*/power1_input 2>/dev/null | head -1)
RAPL=$(ls /sys/class/powercap/intel-rapl:[0-9]/energy_uj 2>/dev/null)
rapl() { [ -n "$RAPL" ] && cat $RAPL 2>/dev/null | awk '{s+=$1} END{print s+0}' || echo 0; }
rapl_ok() { [ -n "$RAPL" ] && cat $RAPL >/dev/null 2>&1; }
now() { date +%s.%N; }

SAMPLES=$(mktemp); trap 'kill $SP 2>/dev/null; rm -f "$SAMPLES"' EXIT
sample_start() { : >"$SAMPLES"; [ -n "$GPU" ] || return; (while :; do cat "$GPU"; sleep 0.5; done >>"$SAMPLES") & SP=$!; }
sample_stop() { kill $SP 2>/dev/null; wait $SP 2>/dev/null; awk '{s+=$1;n++} END{printf "%.1f", n ? s/n/1e6 : 0}' "$SAMPLES"; }
SP=

# Même requête que askAi (src/ai.js) : personnalité en système, « Auteur : question ».
SYSTEM=$(sed -e 's/\r$//' -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g' persona.md | awk 'BEGIN{ORS=""} NR>1{print "\\n"} {print}')
ask() {
  curl -s --max-time 180 "$URL/api/chat" -H 'Content-Type: application/json' -d "{\"model\":\"$MODEL\",\"stream\":false,\"think\":false,\"keep_alive\":-1,\"options\":{\"num_gpu\":99},\"messages\":[{\"role\":\"system\",\"content\":\"$SYSTEM\"},{\"role\":\"user\",\"content\":\"$AUTHOR : $1\"}]}"
}
QUESTIONS=(
  "t'en penses quoi de ma dernière game ?"
  "qui est le meilleur du classement ?"
  "je monte diamant cette semaine, tu paries ?"
  "pourquoi je perds tout le temps en ranked ?"
  "un conseil pour la botlane ?"
)

echo "Modèle $MODEL sur $URL — capteur carte : ${GPU:-absent} — RAPL : $(rapl_ok && echo oui || echo 'non (lancer avec sudo)')"
echo "Chauffe (charge le modèle s'il ne l'est pas)…"
t=$(now); ask "salut" | grep -q '"message"' || { echo "Ollama ne répond pas : $(ask salut | head -c 300)"; exit 1; }
echo "  première réponse : $(awk "BEGIN{printf \"%.1f\", $(now)-$t}") s"

echo "Repos pendant ${IDLE_S} s (modèle chargé, ne mentionnez pas le bot)…"
sample_start; e0=$(rapl); t0=$(now); sleep "$IDLE_S"; e1=$(rapl); t1=$(now)
GPU_IDLE=$(sample_stop); CPU_IDLE=$(awk "BEGIN{printf \"%.1f\", ($e1-$e0)/1e6/($t1-$t0)}")

echo "$N réponses de Daily à $AUTHOR…"
TOKENS=0
sample_start; e0=$(rapl); t0=$(now)
for i in $(seq 1 "$N"); do
  q=${QUESTIONS[$(( (i-1) % ${#QUESTIONS[@]} ))]}; ts=$(now)
  r=$(ask "$q"); tok=$(grep -o '"eval_count":[0-9]*' <<<"$r" | cut -d: -f2)
  TOKENS=$((TOKENS + ${tok:-0}))
  printf '  %-45s %5.1f s  %4s tokens\n' "$q" "$(awk "BEGIN{print $(now)-$ts}")" "${tok:-?}"
done
e1=$(rapl); t1=$(now)
GPU_LOAD=$(sample_stop); CPU_LOAD=$(awk "BEGIN{printf \"%.1f\", ($e1-$e0)/1e6/($t1-$t0)}")

BOT=$(docker stats --no-stream --format '{{.CPUPerc}} CPU, {{.MemUsage}}' bot-elo 2>/dev/null)

awk -v gi="$GPU_IDLE" -v gl="$GPU_LOAD" -v ci="$CPU_IDLE" -v cl="$CPU_LOAD" -v dur="$(awk "BEGIN{print $t1-$t0}")" \
    -v n="$N" -v tok="$TOKENS" -v eff="$EFF" -v price="$PRICE" -v rpd="$REPLIES_PER_DAY" -v bot="${BOT:-n/a}" 'BEGIN{
  per = dur/n; extra = (gl+cl - gi-ci)/eff        # W en plus à la prise pendant une réponse
  wh = extra*per/3600; idle = (gi+ci)/eff
  printf "\n%-28s %8s %8s\n", "", "repos", "réponse"
  printf "%-28s %7.1f W %7.1f W\n", "Carte graphique", gi, gl
  printf "%-28s %7.1f W %7.1f W\n", "Processeur (RAPL)", ci, cl
  printf "%-28s %7.1f W %7.1f W\n", "Total prise (÷ " eff ")", idle, (gl+cl)/eff
  printf "\nDurée moyenne par réponse   : %.1f s (%.1f tokens/s)\n", per, tok/dur
  printf "Surcoût par réponse         : %.3f Wh\n", wh
  printf "Par jour (%d réponses)       : %.1f Wh, soit %.4f €\n", rpd, wh*rpd, wh*rpd/1000*price
  printf "Repos carte+CPU sur 24 h    : %.2f kWh, soit %.2f €/jour, %.0f €/an (serveur entier, pas que le bot)\n", idle*24/1000, idle*24/1000*price, idle*24*365/1000*price
  printf "Conteneur bot-elo (Node)    : %s\n", bot
}'
