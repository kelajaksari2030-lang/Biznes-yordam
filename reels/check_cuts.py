import subprocess, wave, numpy as np, imageio_ffmpeg, math
FF = imageio_ffmpeg.get_ffmpeg_exe()
subprocess.run([FF,"-y","-i","voice_user.mp3","-ac","1","-ar","44100","voice_check.wav"],capture_output=True)
w = wave.open("voice_check.wav"); sr = w.getframerate()
x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32)/32768
def rms_db(a,b):
    seg = x[int(a*sr):int(b*sr)]
    if len(seg)==0: return -99
    return 20*math.log10(max(np.sqrt(np.mean(seg**2)),1e-9))
print("speech rms:", round(rms_db(0.3,2.0),1), "dB")
for c in [2.34,5.94,8.61,11.70]:
    print(f"cut {c}: before {rms_db(c-0.12,c-0.02):.1f} dB | at {rms_db(c-0.02,c+0.02):.1f} dB | after {rms_db(c+0.02,c+0.12):.1f} dB")
