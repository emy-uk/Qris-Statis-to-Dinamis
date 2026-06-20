module.exports = {
  apps: [
    {
      name: "qris-bot",
      script: "./dist/index.mjs",
      instances: 1,
      exec_mode: "fork",
      node_args: "--enable-source-maps",
      env: {
        NODE_ENV: "production",
        PORT: "3000",
        TELEGRAM_BOT_TOKEN: "8895147450:AAFFMImv93x_HO4DHIZV9ONHxwZqYlGYh6c",
        TELEGRAM_CHANNEL_ID: "-1004365631358",
      },
      error_file: "./logs/error.log",
      out_file: "./logs/out.log",
      log_file: "./logs/combined.log",
      time: true,
      merge_logs: true,
    },
  ],
};
