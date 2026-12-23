<script setup>
defineProps({ place: Number, photo: String });
</script>

<template>
  <svg class="medal" :class="{ 'with-photo': photo }" viewBox="0 0 146 86" aria-hidden="true">
    <defs>
      <linearGradient :id="'metal' + place" x2="0.35" y2="1">
        <stop stop-color="var(--shine)"/>
        <stop offset=".46" stop-color="var(--metal)"/>
        <stop offset=".79" stop-color="var(--shade)"/>
        <stop offset="1" stop-color="var(--shine)"/>
      </linearGradient>
    </defs>
    <g :fill="'url(#metal' + place + ')'">
      <path v-if="place === 1" d="M56 19 50 2 65 11 73 0 81 11 96 2 90 19 73 13Z"/>
      <g v-for="dir in [1,-1]" :key="dir" :transform="dir === 1 ? '' : 'translate(146 0) scale(-1 1)'">
        <path d="M58 31 39 30 1 17 17 36 49 47Z M50 50 19 40 33 55 54 60Z M56 63 39 60 49 69 63 72Z"/>
        <path fill="var(--shine)" d="M58 31 39 30 1 17 21 29 44 36Z"/>
      </g>
      <path d="M73 9 105 27 99 60 73 85 47 60 41 27Z" stroke="#151321" stroke-width="2"/>
    </g>
    <path d="M73 15 99 30 94 58 73 78 52 58 47 30Z" fill="#121522" stroke="var(--shade)" stroke-width="2"/>
    <path d="M73 18 96 32 92 56 73 74 54 56 50 32Z" fill="var(--metal)" opacity=".14"/>
    <template v-if="photo">
      <clipPath :id="'crest' + place"><path d="M73 14 100 29.5 95 58.5 73 80 51 58.5 46 29.5Z"/></clipPath>
      <image :href="photo" x="40" y="14" width="66" height="66" preserveAspectRatio="xMidYMid slice" :clip-path="'url(#crest' + place + ')'"/>
      <path d="M73 74 84 80 82 92 73 98 64 92 62 80Z" :fill="'url(#metal' + place + ')'" stroke="#151321" stroke-width="1.5"/>
    </template>
    <text x="73" :y="photo ? 92 : 61" :fill="photo ? '#17101c' : 'var(--shine)'" text-anchor="middle"
          font-family="Barlow Condensed" :font-size="photo ? 17 : 48" font-weight="800">{{ place }}</text>
  </svg>
</template>
