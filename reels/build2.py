import subprocess, imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()
fps = 30
# scenes: (image, frames, z0, z1, fx, fy)
scenes = [
 ("img1.jpg", 90, 1.00, 1.08, 0.50, 0.50),
 ("img2.jpg", 123, 1.00, 1.10, 0.55, 0.55),
 ("img3.jpg", 95, 1.00, 1.08, 0.50, 0.50),
 ("img4.jpg", 106, 1.00, 1.06, 0.50, 0.50),
 ("img4.jpg", 186, 1.10, 1.00, 0.50, 0.50),
]
fc = []
for i,(im,d,z0,z1,fx,fy) in enumerate(scenes):
    z = f"{z0}+({z1}-{z0})*on/{d-1}"
    x = f"max(0,min(iw-iw/zoom,{fx}*iw-iw/zoom/2))"
    y = f"max(0,min(ih-ih/zoom,{fy}*ih-ih/zoom/2))"
    fc.append(f"[{i}:v]scale=2700:4800,zoompan=z='{z}':x='{x}':y='{y}':d={d}:s=1080x1920:fps={fps},setsar=1[v{i}]")
fc.append("[v0][v1][v2][v3][v4]concat=n=5:v=1:a=0,fade=t=out:st=19.4:d=0.6[vout]")
# user voice: cut at silence midpoints, slow 5%, place on timeline
segs = [(0.00,2.34,0.15),(2.34,5.94,3.10),(5.94,8.61,7.20),(8.61,11.70,10.35),(11.70,15.65,13.90)]
for i,(a,b,start) in enumerate(segs,1):
    ms = int(start*1000)
    fc.append(f"[5:a]atrim={a}:{b},asetpts=PTS-STARTPTS,atempo=0.95,adelay={ms}:all=1[a{i}]")
fc.append("[a1][a2][a3][a4][a5]amix=inputs=5:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[voice]")
fc.append("[6:a]volume=0.22,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,afade=t=in:st=0:d=0.6,afade=t=out:st=19.0:d=1.0[mus]")
fc.append("[voice][mus]amix=inputs=2:normalize=0,alimiter=limit=0.95:level=disabled,atrim=0:20,afade=t=out:st=19.5:d=0.5[aout]")
cmd = [FF,"-y"]
for im,_,_,_,_,_ in scenes:
    cmd += ["-i", im]
cmd += ["-i","voice_user.mp3","-i","music.wav",
 "-filter_complex",";".join(fc),"-map","[vout]","-map","[aout]",
 "-t","20","-c:v","libx264","-preset","medium","-crf","19","-pix_fmt","yuv420p","-r","30",
 "-c:a","aac","-b:a","192k","-movflags","+faststart","besto_reels_20s.mp4"]
r = subprocess.run(cmd, capture_output=True, text=True)
print(r.returncode)
print(r.stderr[-800:])
