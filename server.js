// server.js
const express = require('express');
const axios = require('axios');
const bodyParser = require('body-parser');
const app = express();
const port = process.env.PORT || 3322;

app.use(bodyParser.json());
app.use(express.static('public')); // 如果你有静态文件

// === 简单的内存存储 (替代 Cloudflare KV) ===
// 注意：重启容器后数据会丢失。如需持久化，建议改用 Redis 或 SQLite
const DATA_STORE = new Map();

// === 配置项 ===
const CONFIG = {
    PUSH_TYPE: process.env.PUSH_TYPE || 'bark', // bark, serverchan, pushplus
    PUSH_KEY: process.env.PUSH_KEY || '',       // 推送服务的 Key/Token
    BARK_SERVER: process.env.BARK_SERVER || 'https://api.day.app',
};

// === 推送逻辑 ===
async function sendPush(title, content) {
    console.log(`[PUSH] type=${CONFIG.PUSH_TYPE}, title=${title}`);
    try {
        if (CONFIG.PUSH_TYPE === 'bark') {
            // Bark 推送
            const url = `${CONFIG.BARK_SERVER}/${CONFIG.PUSH_KEY}/${encodeURIComponent(title)}/${encodeURIComponent(content)}?icon=https://cdn.jsdelivr.net/gh/nbbk/movecar/demo.jpg`;
            await axios.get(url);
        } else if (CONFIG.PUSH_TYPE === 'serverchan') {
            // Server酱 Turbo 推送
            const url = `https://sctapi.ftqq.com/${CONFIG.PUSH_KEY}.send`;
            await axios.post(url, { title: title, desp: content });
        } else if (CONFIG.PUSH_TYPE === 'pushplus') {
            // PushPlus 推送
            const url = `http://www.pushplus.plus/send`;
            await axios.post(url, { token: CONFIG.PUSH_KEY, title: title, content: content });
        }
        return true;
    } catch (e) {
        console.error('Push Failed:', e.message);
        return false;
    }
}

// === 路由：挪车请求者页面 (扫码后看到的) ===
app.get('/', (req, res) => {
    // 这里嵌入了简化版的请求者前端 HTML
    res.send(`
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>通知车主挪车</title>
        <style>
            body { font-family: -apple-system, sans-serif; padding: 20px; text-align: center; max-width: 600px; margin: 0 auto; }
            button { background: #007bff; color: white; border: none; padding: 15px 30px; font-size: 18px; border-radius: 8px; width: 100%; margin-top: 20px; }
            textarea { width: 100%; height: 80px; margin-top: 10px; padding: 10px; box-sizing: border-box; }
            .status { margin-top: 20px; color: #666; }
        </style>
    </head>
    <body>
        <h2>🚗 呼叫车主挪车</h2>
        <p>如需通知车主，请点击下方按钮。</p>
        <textarea id="msg" placeholder="选填：留言 (例如：车灯没关)"></textarea>
        <button onclick="notify()" id="btn">🔔 通知车主</button>
        <div class="status" id="status"></div>
        <script>
            function notify() {
                const btn = document.getElementById('btn');
                const status = document.getElementById('status');
                const msg = document.getElementById('msg').value;
                btn.disabled = true;
                btn.innerText = "正在获取位置...";

                if(!navigator.geolocation) {
                    sendNotify(msg, null);
                    return;
                }

                navigator.geolocation.getCurrentPosition(
                    (pos) => {
                        sendNotify(msg, { lat: pos.coords.latitude, lng: pos.coords.longitude });
                    },
                    (err) => {
                        alert("获取位置失败，将发送无位置通知");
                        sendNotify(msg, null);
                    },
                    { enableHighAccuracy: true, timeout: 5000 }
                );
            }

            function sendNotify(msg, loc) {
                document.getElementById('btn').innerText = "发送中...";
                fetch('/api/notify', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({ msg, loc })
                })
                .then(res => res.json())
                .then(data => {
                    document.getElementById('btn').style.display = 'none';
                    document.getElementById('status').innerHTML = '<h3>✅ 已通知车主</h3><p>请耐心等待，车主收到消息后会处理。</p>';
                })
                .catch(err => {
                    document.getElementById('btn').innerText = "重试";
                    document.getElementById('btn').disabled = false;
                    alert("发送失败，请重试");
                });
            }
        </script>
    </body>
    </html>
    `);
});

// === API：接收挪车通知 ===
app.post('/api/notify', async (req, res) => {
    const { msg, loc } = req.body;
    const reqId = Date.now().toString(); // 生成唯一ID
    const time = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
    
    // 存入内存
    DATA_STORE.set(reqId, { msg, loc, time, status: 'pending' });

    // 构建推送内容
    let pushTitle = '🚗 挪车通知';
    let pushContent = `时间: ${time}\n留言: ${msg || '无留言'}`;
    
    // 生成车主查看链接 (注意：这里需要换成你部署后的实际域名/IP)
    // 假如 Docker 部署在本地，通过 DDNS 或内网穿透访问，这里需要配置
    const confirmUrl = `${process.env.APP_URL || 'http://localhost:3322'}/owner/${reqId}`;
    
    if (loc) {
        pushContent += `\n\n📍 对方位置: https://maps.google.com/?q=${loc.lat},${loc.lng}`;
    } else {
        pushContent += `\n\n⚠️ 对方未授权位置，请谨慎判别`;
    }
    pushContent += `\n\n👉 点击处理: ${confirmUrl}`;

    // 发送推送
    await sendPush(pushTitle, pushContent);

    res.json({ success: true, id: reqId });
});

// === 路由：车主确认页面 ===
app.get('/owner/:id', (req, res) => {
    const id = req.params.id;
    const data = DATA_STORE.get(id);

    if (!data) return res.status(404).send('请求不存在或已过期');

    res.send(`
    <!DOCTYPE html>
    <html>
    <head>
        <title>车主确认</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>body{padding:20px;font-family:sans-serif;}</style>
    </head>
    <body>
        <h2>👋 收到挪车请求</h2>
        <p><strong>时间：</strong>${data.time}</p>
        <p><strong>留言：</strong>${data.msg || '无'}</p>
        ${data.loc ? `<p><a href="https://maps.google.com/?q=${data.loc.lat},${data.loc.lng}" target="_blank">查看对方位置</a></p>` : '<p style="color:red">对方未提供位置</p>'}
        <hr/>
        <p>如果您正在前往，可以点击确认，对方将看到您的反馈。</p>
        <button style="padding:10px 20px;background:green;color:white;border:none;border-radius:5px;" onclick="alert('功能演示：已确认前往！')">我正在过去</button>
    </body>
    </html>
    `);
});

app.listen(port, () => {
    console.log(`MoveCar Docker app listening at http://localhost:${port}`);
});