FROM node:18-alpine

WORKDIR /app

# Copy frontend source
COPY frontend/ ./frontend/

# Install and build frontend
WORKDIR /app/frontend
RUN npm install
RUN npm run build

# Install a simple static server
RUN npm install -g serve

# Expose the Hugging Face port
EXPOSE 7860

# Serve the built frontend
CMD ["serve", "-s", "dist", "-l", "7860"]
