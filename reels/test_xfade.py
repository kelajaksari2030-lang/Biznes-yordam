import subprocess, imageio_ffmpeg
FF=imageio_ffmpeg.get_ffmpeg_exe(); fps=30
scenes=[("img1.jpg",93,1.00,1.16),("img2.jpg",126,1.00,1.18),("img3.jpg",99,1.14,1.00),("img4.jpg",111,1.00,1.12),("img4.jpg",219,1.12,1.00)]
fc=[]
for i,(im,d,z0,z1) in enumerate(scenes):
    p=f"on/{d-1}"
    z=f"{z0}+({z1}-{z0})*(3*pow({p},2)-2*pow({p},3))"
    fc.append(f"[{i}:v]scale=2700:4800,zoompan=z='{z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={d}:s=1080x1920:fps={fps},setsar=1,format=yuv420p,settb=AVTB[v{i}]")
fc.append("[v0][v1]xfade=transition=smoothleft:duration=0.3:offset=2.7[x1]")
fc.append("[x1][v2]xfade=transition=slideup:duration=0.3:offset=6.5[x2]")
fc.append("[x2][v3]xfade=transition=circleopen:duration=0.3:offset=9.4[x3]")
fc.append("[x3][v4]xfade=transition=fade:duration=0.3:offset=12.7[vout]")
cmd=[FF,"-y"]
for im,_,_,_ in scenes: cmd+=["-i",im]
cmd+=["-filter_complex",";".join(fc),"-map","[vout]","-t","20","-c:v","libx264","-preset","veryfast","-crf","23","-pix_fmt","yuv420p","test_xfade.mp4"]
r=subprocess.run(cmd,capture_output=True,text=True); print(r.returncode); print(r.stderr[-400:])
