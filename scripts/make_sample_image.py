from PIL import Image, ImageDraw, ImageFont
img = Image.new("RGB", (960, 540), (246, 248, 250))
d = ImageDraw.Draw(img)
d.rounded_rectangle([24, 24, 935, 515], radius=18, fill=(255, 255, 255), outline=(208, 215, 222), width=2)
d.rectangle([24, 24, 935, 96], fill=(238, 242, 247))
for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
    d.ellipse([52 + i * 26, 48, 70 + i * 26, 66], fill=c)
try:
    font_big = ImageFont.truetype("C:/Windows/Fonts/msyhbd.ttc", 46)
    font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 28)
    font_small = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 22)
except OSError:
    font_big = font = font_small = ImageFont.load_default()
d.text((80, 150), "相对路径图片", fill=(31, 35, 40), font=font_big)
d.text((80, 228), "由 mdview:// 协议从文档所在目录读取", fill=(89, 99, 110), font=font)
d.line([80, 300, 880, 300], fill=(216, 222, 228), width=2)
d.text((80, 330), "如果这张卡片能显示，说明本地图片链路是通的。", fill=(89, 99, 110), font=font_small)
d.text((80, 380), "sample/image.png", fill=(9, 105, 218), font=font_small)
img.save(r"D:\Projects\markdown-reader\sample\image.png")
print("ok")
