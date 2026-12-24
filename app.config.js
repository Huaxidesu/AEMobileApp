module.exports = {
  "expo": {
    "name": "HorizonMobile",
    "slug": "HorizonMobile",
    "version": "0.2.0",
    "orientation": "portrait",
    "icon": "./assets/icon.png",
    "userInterfaceStyle": "light",
    "splash": {
      "resizeMode": "contain",
      "backgroundColor": "#0B0E14"
    },
    "ios": {
      "supportsTablet": true,
      "bundleIdentifier": "com.dsmnh.mobile.app",
      "buildNumber": "1"
    },
    "android": {
      "adaptiveIcon": {
        "foregroundImage": "./assets/adaptive-icon.png",
        "backgroundColor": "#0F162E",
      },
      "package": "com.dsmnh.mobile.app",
      "versionCode": 2
    },
    "web": {
      "favicon": "./assets/favicon.png"
    },
    "extra": {
      "eas": {
        "projectId": "592a287e-bcc2-4ace-b3fc-efe1f73ec693"
      },
      "defaultServer": {
        "vars": [
          "EXPO_PUBLIC_DEFAULT_SERVER_HOSTS",
          "EXPO_PUBLIC_DEFAULT_SERVER_PORTS",
          "EXPO_PUBLIC_DEFAULT_SERVER_NAMES",
          "EXPO_PUBLIC_DEFAULT_SERVER_TAGS"
        ],
        "note": "构建期预置线路：逗号分隔、按位置一一对应，主机决定条数，空主机位丢弃，名称回退主机名，端口回退 44444；登录屏仅在没有上次连接记录时按第一条预填。解析见 src/builddefaults.ts"
      }
    },
    "plugins": [[
      "expo-build-properties",
      {
        "android": {
          "usesCleartextTraffic": true
        }
      }
    ]]
  }
}