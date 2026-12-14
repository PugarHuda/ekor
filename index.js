// index.js
import "./polyfill"
import "expo-router/entry"
import { registerWidgetTaskHandler } from "react-native-android-widget"
import { widgetTaskHandler } from "./src/widget/handler"
import "./src/widget/background"

registerWidgetTaskHandler(widgetTaskHandler)
