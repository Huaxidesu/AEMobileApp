import Constants from 'expo-constants';
export const APP_VERSION = Constants.nativeAppVersion || Constants.expoConfig?.version || require('../package.json').version;
