# 使用轻量级 Node.js 镜像
FROM node:18-alpine

# 设置工作目录
WORKDIR /app

# 复制依赖文件
COPY package.json ./

# 安装依赖
RUN npm install --production

# 复制源代码
COPY server.js ./

# 暴露端口
EXPOSE 3322

# 启动应用
CMD ["npm", "start"]