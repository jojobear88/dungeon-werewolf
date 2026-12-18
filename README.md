# Ma Sói online (PWA)

## Chạy trên máy
```
npm install
npm start
```
Mở http://localhost:3000. Người khác trong cùng mạng Wi-Fi vào `http://<IP máy bạn>:3000`.

## Chơi cùng máy
- Trong phòng chờ, chủ phòng nhập số lượng rồi bấm **🤖 Thêm máy** (mỗi lần tối đa 50, thêm bao nhiêu lần cũng được — không giới hạn tổng số máy; giới hạn 24 người chỉ áp dụng cho người thật). Bấm ✕ để mời một máy ra, hoặc **Xoá máy** để xoá hết.
- Máy tự nhận vai, hành động ban đêm, **tham gia thảo luận** (chia sẻ kết quả soi, nghi ngờ, buộc tội, trả lời khi bị nhắc tên), **biện luận** khi bị đưa lên giàn treo, bỏ phiếu và phán quyết. Máy chỉ dùng thông tin mà vai của nó được biết.
- Trong lúc thảo luận, mỗi người chơi bấm **⏩ Đồng ý bỏ phiếu ngay**. Khi tất cả người chơi còn sống (không tính máy) đều đồng ý, thảo luận kết thúc và chuyển sang bỏ phiếu.

## Đưa lên Internet (miễn phí)
Đẩy repo lên GitHub, rồi tạo **Web Service** trên Render.com (Build: `npm install`, Start: `npm start`).
Sau khi có link https, điện thoại có thể "Thêm vào màn hình chính" để cài như ứng dụng.

## Thử nghiệm
- `npm run sim`: 150 ván bot tự chơi để kiểm tra luật.
- `npm run botsim`: các ván chỉ gồm máy (kể cả phòng 40–80 máy) và kiểm tra tính năng đồng ý bỏ phiếu sớm.
- `node test/bots.js <MÃ PHÒNG> 7`: thêm 7 bot qua mạng (giả lập người chơi) vào một phòng.

Nhật ký mỗi ván được lưu tự động trong `data/logs/`.
Ảnh lá bài được tạo lại bằng `tools_img.ps1`.

## Đường dẫn trò chơi trực tuyến
https://dungeon-werewolf.onrender.com/
