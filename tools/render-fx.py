from pathlib import Path
import math, random, struct, wave, sys
root = Path(sys.argv[1]) / 'assets/resources/audio/fx'
root.mkdir(exist_ok=True)
rate = 16000
rng = random.Random(7812)

def tone(a, b, duration, gain, kind='sine', delay=0):
    return (a,b,duration,gain,kind,delay)
def noise(duration, gain, cutoff, delay=0):
    return (cutoff,cutoff,duration,gain,'noise',delay)
def write(name, *voices):
    samples = [0.0] * (1 + int(rate * max(duration + delay for _,_,duration,_,_,delay in voices)))
    for a,b,duration,gain,kind,delay in voices:
        phase = previous = 0
        start = int(delay * rate)
        for i in range(int(duration * rate)):
            t = i / rate
            frac = t / duration
            if kind == 'noise':
                mix = 1 - math.exp(-2 * math.pi * max(120, a * (1-frac*.75)) / rate)
                previous += mix * (rng.uniform(-1, 1) - previous)
                value = previous
            else:
                phase += (a * (b / a) ** frac) / rate
                if kind == 'square': value = .75 if phase % 1 < .5 else -.75
                elif kind == 'triangle': value = 1 - 4 * abs(phase % 1 - .5)
                else: value = math.sin(2 * math.pi * phase)
            envelope = min(1, t / .007) * (1-frac) ** 1.5
            samples[start+i] += gain * envelope * value
    with wave.open(str(root / (name + '.wav')), 'wb') as file:
        file.setparams((1, 2, rate, 0, 'NONE', 'not compressed'))
        file.writeframes(struct.pack('<'+'h'*len(samples), *(int(max(-1,min(1,s)) * 32767) for s in samples)))

for weapon in ('shell','heavy','grenade','scatter','drill'):
    heavy = weapon == 'heavy'
    grenade = weapon == 'grenade'
    scatter = weapon == 'scatter'
    drill = weapon == 'drill'
    extra = [tone(600,140,.18,.07,'square')] if drill else []
    if scatter:
        for delay in (.04,.08):
            extra.extend([tone(210,65,.14,.16,'triangle',delay),noise(.11,.14,3200,delay)])
    write('fire-'+weapon, tone(95 if heavy else 260 if grenade else 160,32 if heavy else 55,.35 if heavy else .22,.5 if heavy else .32,'triangle'), noise(.17,.28,1400 if grenade else 4200), noise(.42,.09,1100), *extra)
    write('explosion-'+weapon,tone(78 if heavy else 115,25,.95 if heavy else .65,.28 if scatter else .48),noise(1.1 if heavy else .75,.23 if scatter else .48,2400),noise(.19,.15,5200))
write('hit',tone(920,190,.12,.09,'triangle'),noise(.12,.09,2800))
write('shield',*(tone(f,f*1.02,.45,.07,'sine',i*.07) for i,f in enumerate([440,660,880])),noise(.28,.035,6000))
write('shield-hit',tone(1250,520,.28,.1),tone(1580,790,.24,.045))
write('move',tone(95,65,.17,.06,'triangle'),noise(.13,.06,900),tone(220,140,.06,.025,'square',.06))
write('jump',tone(180,750,.3,.08,'triangle'),noise(.3,.12,3400))
write('land',tone(110,45,.22,.12),noise(.3,.16,1500))
write('bounce',tone(450,170,.16,.12,'triangle'),noise(.075,.06,1800))
write('drill',tone(150,70,.4,.035,'square'),noise(.5,.16,1800))
write('energy',tone(880,880,.16,.045),tone(1320,1320,.2,.04,'sine',.09))
write('turn',tone(440,440,.18,.05),tone(660,660,.22,.04,'sine',.11))
write('win',*(tone(f,f,.55,.1,'triangle',i*.13) for i,f in enumerate([523,659,784,1047])))
write('lose',*(tone(f,f*.98,.6,.08,'sine',i*.18) for i,f in enumerate([392,330,262])))
write('draw',*(tone(f,f,.6,.055) for f in [440,554,660]))
write('select',tone(660,880,.07,.035,'triangle'))
write('ui',tone(520,390,.065,.03,'triangle'))
