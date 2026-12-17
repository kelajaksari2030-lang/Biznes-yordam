import asyncio, edge_tts, subprocess, json, imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()
VOICE = "uz-UZ-SardorNeural"
lines = [
 ("v1", "Hali ham hammasini daftarga yozasizmi?", "+10%"),
 ("v2", "Savdo, ombor va qarzlar — endi bitta joyda.", "+8%"),
 ("v3", "Har kuni Telegramga tayyor hisobot keladi.", "+8%"),
 ("v4", "Reklama matnini esa sun'iy intellekt yozib beradi.", "+8%"),
 ("v5", "Do'stingizga yuboring va Bestoni bepul sinab ko'ring!", "+8%"),
]
async def one(name, text, rate):
    c = edge_tts.Communicate(text, VOICE, rate=rate)
    await c.save(f"{name}.mp3")
async def main():
    for n,t,r in lines:
        await one(n,t,r)
asyncio.run(main())
for n,_,_ in lines:
    out = subprocess.run([FF,"-i",f"{n}.mp3","-f","null","-"],capture_output=True,text=True).stderr
    dur = [l for l in out.splitlines() if "time=" in l][-1].split("time=")[1].split(" ")[0]
    print(n, dur)
