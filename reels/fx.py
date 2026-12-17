import numpy as np, wave, math
from PIL import Image
# shine sweep overlay
W,H = 1080,1920
yy,xx = np.mgrid[0:H,0:W]
d = (xx-W/2) + 0.35*(yy-H/2)
alpha = (0.32*255*np.exp(-(d/150.0)**2)).astype(np.uint8)
rgba = np.zeros((H,W,4),dtype=np.uint8)
rgba[...,0:3] = 255
rgba[...,3] = alpha
Image.fromarray(rgba,"RGBA").save("shine.png")
# whoosh
SR=44100; dur=0.9; n=int(SR*dur); t=np.arange(n)/SR
rng=np.random.default_rng(11)
noise=rng.standard_normal(n)
# simple lowpass sweep via cumulative smoothing blocks
out=np.zeros(n); prev=0.0
for i in range(n):
    a=0.02+0.25*(i/n)
    prev=prev*(1-a)+noise[i]*a
    out[i]=prev
env=np.sin(np.pi*np.clip(t/dur,0,1))**2
sweep=np.sin(2*np.pi*(180*np.exp(-t*2.2)+55)*t)*0.25
sig=(out/np.max(np.abs(out))*0.8+sweep)*env
sig=sig/np.max(np.abs(sig))*0.9
pcm=(sig*32767).astype(np.int16)
with wave.open("whoosh.wav","wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print("fx ok")
