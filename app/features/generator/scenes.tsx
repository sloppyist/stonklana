import { Circle, Ellipse, G, Path, Rect, Text } from 'react-native-svg'
import type { Template } from './templates'

const ink = '#17141d'
export function Scene({ name }: { name: Template['name'] }) {
  switch (name) {
    case 'Are Ya Winning, Son?':
      return (
        <G fill="none" stroke="black" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
          <Path d="M8 229V9h139v219M9 9l61 27v202L9 229M58 127v4" />
          <Ellipse cx="105" cy="68" rx="22" ry="24" />
          <Path d="M81 57l50-13M91 53l-6-19 26-6 9 19" strokeWidth="5" />
          <Path d="M108 64v3m11-5v3m-14 11q8 8 17-2l15 4m-35 14-4 70-18 66m18-66 28 67m-26-116-40 16m40-16 25 33" />
          <Path d="M194 237v-113h15l9 51h64v62M210 193h66m18 42v-96h110M327 137l-13-65h12l14 65m-24 0h41" />
          <Ellipse cx="247" cy="87" rx="29" ry="28" />
          <Path d="M228 66l-8-16 17 9 6-14 9 14 21-7-6 16M260 83v3m10-2v3m-12 13 10-2m-24 18-9 54 47 1 9 58h-15m-34-95 28 8 39-8M230 232h23m-11 0v-37" />
        </G>
      )
    case 'Stonks':
      return (
        <G>
          <Rect width={404} height={240} fill="#143c6a" />
          {Array.from({ length: 12 }, (_, i) => (
            <Path key={i} d={`M${i * 36} 0v240 M0 ${i * 36}h404`} stroke="#4079aa" />
          ))}
          <Path d="M108 182L212 96L258 122L347 43" stroke="#ff9824" strokeWidth={23} fill="none" />
          <Path d="M302 31L380 15L360 93Z" fill="#ff9824" />
          <Path d="M0 240V177Q8 151 78 132H133L211 172L228 240" fill="#101827" />
          <Path d="M64 138L119 234L149 149L120 132Z" fill="#fafafa" />
          <Path d="M94 155L115 171L135 152L116 145Z M115 165L108 215L119 235L130 205Z" fill="#c23c38" />
          <Path
            d="M65 143L59 103Q34 13 111 13Q164 16 153 81L157 110L134 141L114 153Z"
            fill="#d6cbc2"
            stroke={ink}
            strokeWidth={2}
          />
          <Path d="M67 142L52 63L74 27L94 19L72 73L88 123L129 145L114 153ZM128 68L145 100L125 102" fill="#978e8c" />
          <Path d="M82 69L114 72L88 75M134 72L154 67L148 74M107 120L141 112" stroke={ink} strokeWidth={3} />
          <Text x={212} y={213} fontSize={54} fontWeight="bold" fill="white">
            stonks
          </Text>
        </G>
      )
    case 'Two Buttons':
      return (
        <G stroke={ink} strokeWidth={4}>
          <Path d="M0 0H404V240H0Z" fill="#ffdb85" />
          <Path d="M0 0H216L183 240H0Z" fill="#86aeb7" />
          {[45, 130].map((x) => (
            <G key={x} transform={`translate(${x} 130)`}>
              <Ellipse cy={14} rx={35} ry={23} fill={ink} />
              <Ellipse rx={32} ry={23} fill="#ff4944" />
              <Path d="M-21 0Q-15 -13 3 -13" stroke="white" fill="none" />
            </G>
          ))}
          <Path d="M72 0L65 65Q67 85 84 76L94 46L95 95Q106 110 115 95L120 51Q175 61 173 0" fill="white" />
          <Path d="M205 240Q208 181 296 177Q377 176 404 226V240" fill="#db4946" />
          <Path d="M250 75Q245 15 313 21Q385 23 365 111Q374 194 300 195Q246 187 250 75" fill="#ffa77c" />
          <Path d="M246 104Q213 8 315 12Q412 7 365 118L347 69L254 60" fill={ink} />
          <Path d="M253 85L286 98M330 83L302 98M269 158Q283 124 321 161Z" fill="white" />
          <Circle cx={272} cy={111} r={5} />
          <Circle cx={315} cy={111} r={5} />
          <Path d="M346 92Q322 135 349 131Q369 128 346 92" fill="#85e2ff" />
        </G>
      )
    case 'Expanding Brain':
      return (
        <G>
          <Rect width={404} height={240} fill="#162440" />
          {[0, 1, 2].map((i) => (
            <G key={i} transform={`translate(${67 + 135 * i} 120)`}>
              <Circle r={41 + 10 * i} fill={['#324972', '#3565be', '#8156de'][i]} />
              <Path
                d="M-15 65L-16 37Q-39 12 -32 -14C-27 -65 50 -61 34 -1L45 17H32L28 38H7V65"
                fill="#161537"
                stroke="#eeeaff"
                strokeWidth={2}
              />
              <G transform={`translate(0 -19) scale(${0.47 + i * 0.48})`}>
                <Path
                  d="M-27 6Q-42 -10 -20 -16Q-13 -32 0 -21Q16 -32 22 -14Q39 -12 30 5Q27 18 8 10Q0 23 -12 13Q-25 20 -27 6Z"
                  fill={['#96b9ff', '#73fff5', '#fff78e'][i]}
                  stroke="white"
                  strokeWidth={2}
                />
                <Path
                  d="M0 -20V14M-19 -15Q-23 -4 -10 -5L-14 7M19 -14L11 -6L21 1"
                  fill="none"
                  stroke="#554b99"
                  strokeWidth={2}
                />
              </G>
              {i === 2 && (
                <Path
                  d="M0 -69V-94M32 -61L51 -82M-33 -60L-51 -81M44 -34L61 -39M-44 -34L-61 -39"
                  stroke="#fff78e"
                  strokeWidth={5}
                />
              )}
            </G>
          ))}
        </G>
      )
  }
}
