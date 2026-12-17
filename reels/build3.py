import subprocess, imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()
fps=30
# (image, frames, z0, z1, fx, fy)
scenes=[("img1.jpg",93,1.00,1.16,0.50,0.50),
        ("img2.jpg",126,1.00,1.18,0.55,0.55),
        ("img3.jpg",99,1.14,1.00,0.50,0.50),
        ("img4.jpg",111,1.00,1.12,0.50,0.50),
        ("img4.jpg",219,1.12,1.00,0.50,0.50)]
fc=[]
for i,(im,d,z0,z1,fx,fy) in enumerate(scenes):
    p=f"on/{d-1}"
    z=f"{z0}+({z1}-{z0})*(3*pow({p},2)-2*pow({p},3))"
    x=f"max(0,min(iw-iw/zoom,{fx}*iw-iw/zoom/2))"
    y=f"max(0,min(ih-ih/zoom,{fy}*ih-ih/zoom/2))"
    fc.append(f"[{i}:v]scale=2700:4800,zoompan=z='{z}':x='{x}':y='{y}':d={d}:s=1080x1920:fps={fps},setsar=1,format=yuv420p,settb=AVTB[v{i}]")
fc.append("[v0][v1]xfade=transition=smoothleft:duration=0.3:offset=2.7[x1]")
fc.append("[x1][v2]xfade=transition=slideup:duration=0.3:offset=6.5[x2]")
fc.append("[x2][v3]xfade=transition=circleopen:duration=0.3:offset=9.4[x3]")
fc.append("[x3][v4]xfade=transition=fade:duration=0.3:offset=12.7[x4]")
fc.append("[x4]eq=contrast=1.06:saturation=1.12,unsharp=5:5:0.5:5:5:0.0[graded]")
fc.append("[7:v]format=rgba,scale=1080:1920,split=2[shine1][shine2]")
fc.append("[graded][shine1]overlay=x='-1100+2200*(t-12.9)/1.6':y=0:enable='between(t,12.9,14.5)':format=auto[s1]")
fc.append("[s1][shine2]overlay=x='-1100+2200*(t-17.2)/1.6':y=0:enable='between(t,17.2,18.8)':format=auto[s2]")
fc.append("[8:v]format=rgba[bar]")
fc.append("[s2][bar]overlay=x='-1080+1080*t/20':y=1910[v0]")
fc.append("[10:v]format=rgba,fade=t=in:st=15.2:d=0.4:alpha=1[info]")
fc.append("[v0][info]overlay=0:0,fade=t=out:st=19.4:d=0.6,format=yuv420p[vout]")
# voice: no time stretch, gaps ~0.2s
segs=[(0.00,2.34,150),(2.34,5.94,2750),(5.94,8.61,6550),(8.61,11.70,9450),(11.70,15.65,12750)]
for i,(a,b,ms) in enumerate(segs,1):
    fc.append(f"[5:a]atrim={a}:{b},asetpts=PTS-STARTPTS,adelay={ms}:all=1[a{i}]")
fc.append("[a1][a2][a3][a4][a5]amix=inputs=5:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[voice]")
fc.append("[9:a]asplit=4[w1][w2][w3][w4]")
for i,ms in enumerate([2550,6350,9250,12550],1):
    fc.append(f"[w{i}]adelay={ms}:all=1,volume=0.30[ww{i}]")
fc.append("[ww1][ww2][ww3][ww4]amix=inputs=4:normalize=0,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[wh]")
fc.append("[6:a]volume=0.20,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,afade=t=in:st=0:d=0.6,afade=t=out:st=19.0:d=1.0[mus]")
fc.append("[voice][wh][mus]amix=inputs=3:normalize=0,alimiter=limit=0.95:level=disabled,atrim=0:20,afade=t=out:st=19.5:d=0.5[aout]")
cmd=[FF,"-y"]
for im,_,_,_,_,_ in scenes: cmd+=["-i",im]
cmd+=["-i","voice_user.mp3","-i","music.wav","-loop","1","-framerate","30","-t","20","-i","shine.png",
 "-f","lavfi","-i","color=c=0xF5B85C:s=1080x10:r=30:d=20", "-i","whoosh.wav","-loop","1","-framerate","30","-t","20","-i","cta_info.png",
 "-filter_complex",";".join(fc),"-map","[vout]","-map","[aout]","-t","20",
 "-c:v","libx264","-preset","medium","-crf","19","-pix_fmt","yuv420p","-r","30",
 "-c:a","aac","-b:a","192k","-movflags","+faststart","besto_reels_20s.mp4"]
r=subprocess.run(cmd,capture_output=True,text=True)
print(r.returncode); print(r.stderr[-1200:])
