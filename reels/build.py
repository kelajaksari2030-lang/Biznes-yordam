import numpy as np, wave, subprocess, math, imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()
SR = 44100
T = 20.0
N = int(SR*T)
t = np.arange(N)/SR
L = np.zeros(N); R = np.zeros(N)

def note(freq):
    return 440.0*2**((freq-69)/12)  # midi -> hz actually 69=A4=440

def midi(m): return 440.0*2**((m-69)/12)

# chords: Am, F, C, G (midi notes)
chords = [
    [57, 60, 64, 69],  # Am
    [53, 57, 60, 65],  # F
    [48, 52, 55, 60],  # C
    [55, 59, 62, 67],  # G
]
beat = 0.6  # 100 bpm
bar = beat*4

def add(sig, start, gain=1.0, pan=0.0):
    global L, R
    i0 = int(start*SR)
    if i0 >= N: return
    seg = sig[:N-i0]
    l = math.cos((pan+1)*math.pi/4); r = math.sin((pan+1)*math.pi/4)
    L[i0:i0+len(seg)] += seg*gain*l
    R[i0:i0+len(seg)] += seg*gain*r

# pad chords
for b in range(int(math.ceil(T/bar))):
    notes = chords[b % 4]
    dur = bar
    n = int(dur*SR)
    tt = np.arange(n)/SR
    env = np.minimum(tt/0.25, 1.0)*np.minimum((dur-tt)/0.35, 1.0)
    env = np.clip(env, 0, 1)
    pad = np.zeros(n)
    for m in notes:
        f = midi(m)
        pad += np.sin(2*np.pi*f*tt) + 0.35*np.sin(2*np.pi*2*f*tt) + 0.12*np.sin(2*np.pi*3*f*tt)
    pad = pad/len(notes)*env
    add(pad, b*bar, 0.16, -0.15)
    add(pad, b*bar, 0.16, 0.15)

# pluck arpeggio (eighth notes)
for b in range(int(math.ceil(T/beat/2))):
    start = b*beat/2
    notes = chords[int(start/bar) % 4]
    m = notes[[0,2,1,3,2,1,3,2][b % 8]] + 12
    f = midi(m)
    dur = 0.28
    n = int(dur*SR); tt = np.arange(n)/SR
    env = np.exp(-tt*11)
    sig = (np.sin(2*np.pi*f*tt) + 0.4*np.sin(2*np.pi*2*f*tt))*env
    pan = 0.35 if b % 2 else -0.35
    add(sig, start, 0.10, pan)

# kick on beats
for b in range(int(T/beat)):
    dur = 0.22; n = int(dur*SR); tt = np.arange(n)/SR
    f = 110*np.exp(-tt*22) + 45
    ph = 2*np.pi*np.cumsum(f)/SR
    sig = np.sin(ph)*np.exp(-tt*18)
    add(sig, b*beat, 0.28, 0.0)

# hat on offbeats
rng = np.random.default_rng(7)
for b in range(int(T/beat)):
    for off in (0.5,):
        dur = 0.06; n = int(dur*SR); tt = np.arange(n)/SR
        noise = rng.standard_normal(n)
        noise = np.diff(noise, prepend=0)
        sig = noise*np.exp(-tt*55)
        add(sig, (b+off)*beat, 0.035, 0.3 if b % 2 else -0.3)

# gentle master
mix = np.stack([L,R], axis=1)
peak = np.max(np.abs(mix))
mix = mix/peak*0.85
pcm = (np.clip(mix,-1,1)*32767).astype(np.int16)
with wave.open('music.wav','wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(pcm.tobytes())

# video filter graph
fps = 30
scenes = [(1, 3.2, 1.00, 1.08, 0.5, 0.5), (2, 3.7, 1.00, 1.10, 0.55, 0.55), (3, 3.3, 1.00, 1.08, 0.5, 0.5), (4, 9.8, 1.10, 1.00, 0.5, 0.5)]
fc = []
for idx,(im,dur,z0,z1,fx,fy) in enumerate(scenes):
    d = round(dur*fps)
    z = f"{z0}+({z1}-{z0})*on/{d-1}"
    x = f"max(0,min(iw-iw/zoom,{fx}*iw-iw/zoom/2))"
    y = f"max(0,min(ih-ih/zoom,{fy}*ih-ih/zoom/2))"
    fc.append(f"[{idx}:v]scale=2700:4800,zoompan=z='{z}':x='{x}':y='{y}':d={d}:s=1080x1920:fps={fps},setsar=1[v{idx}]")
fc.append("[v0][v1][v2][v3]concat=n=4:v=1:a=0,fade=t=out:st=19.4:d=0.6[vout]")
# voice timing
starts = [0.10, 3.30, 7.00, 10.30, 15.00]
for i,s in enumerate(starts, 1):
    ms = int(s*1000)
    fc.append(f"[{3+i}:a]adelay={ms}|{ms}[a{i}]")
fc.append("[a1][a2][a3][a4][a5]amix=inputs=5:normalize=0,volume=1.0,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[voice]")
fc.append("[7:a]volume=0.18,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,afade=t=in:st=0:d=0.6,afade=t=out:st=19.0:d=1.0[mus]")
fc.append("[voice][mus]amix=inputs=2:normalize=0,volume=1.8,alimiter=limit=0.95:level=disabled,atrim=0:20,afade=t=out:st=19.5:d=0.5[aout]")
cmd = [FF,"-y",
 "-i","img1.jpg",
 "-i","img2.jpg",
 "-i","img3.jpg",
 "-i","img4.jpg",
 "-i","v1.mp3","-i","v2.mp3","-i","v3.mp3","-i","v4.mp3","-i","v5.mp3","-i","music.wav",
 "-filter_complex",";".join(fc),"-map","[vout]","-map","[aout]",
 "-t","20","-c:v","libx264","-preset","medium","-crf","19","-pix_fmt","yuv420p","-r","30",
 "-c:a","aac","-b:a","192k","-movflags","+faststart","besto_reels_20s.mp4"]
r = subprocess.run(cmd, capture_output=True, text=True)
print(r.returncode)
print(r.stderr[-1500:])
