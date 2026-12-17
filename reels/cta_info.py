from PIL import Image, ImageDraw, ImageFont

W, H = 1080, 1920
img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# panel
x0, x1, y0, y1 = 46, 1034, 1690, 1888
d.rounded_rectangle([x0, y0, x1, y1], radius=36, fill=(6, 36, 26, 225), outline=(245, 184, 92, 255), width=4)

f_url = ImageFont.truetype("Montserrat-SemiBold.ttf", 44)
f_bot = ImageFont.truetype("Montserrat-Bold.ttf", 76)

url = "biznes-yordam.aslamboy927.workers.dev"
bot = "@Bestouzbbot"

w1 = d.textlength(url, font=f_url)
w2 = d.textlength(bot, font=f_bot)
d.text(((W - w1) / 2, y0 + 32), url, font=f_url, fill=(255, 255, 255, 255))
d.text(((W - w2) / 2, y0 + 104), bot, font=f_bot, fill=(245, 184, 92, 255))

img.save("cta_info.png")
print("ok", w1, w2)
