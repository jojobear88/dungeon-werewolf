# Ma Sói online (PWA)

## Chạy trên máy
```
cd webapp
npm install
npm start
```
Mở http://localhost:3000. Người khác trong cùng mạng Wi-Fi vào `http://<IP máy bạn>:3000`.

## Đưa lên Internet (miễn phí)
Đẩy thư mục `webapp` lên GitHub, rồi tạo **Web Service** trên Render.com (Build: `npm install`, Start: `npm start`).
Sau khi có link https, điện thoại có thể "Thêm vào màn hình chính" để cài như ứng dụng.

## Thử nghiệm
- `npm run sim`: 150 ván bot tự chơi để kiểm tra luật.
- `node test/bots.js <MÃ PHÒNG> 7`: thêm 7 bot vào một phòng.

Nhật ký mỗi ván được lưu tự động trong `data/logs/`.
Ảnh lá bài được tạo lại bằng `tools_img.ps1`.
