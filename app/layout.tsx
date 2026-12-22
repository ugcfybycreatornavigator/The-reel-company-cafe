import type { Metadata,Viewport } from "next";
import "./globals.css";
export const metadata: Metadata = {title:"The Reel Company Café — Point of sale",description:"Orders, billing, inventory and customer accounts in one café workspace.",manifest:"/manifest.webmanifest",icons:{icon:"/logo.png",apple:"/logo.png"},appleWebApp:{capable:true,statusBarStyle:"default"}};
export const viewport:Viewport={width:"device-width",initialScale:1,viewportFit:"cover",themeColor:"#254FE5"};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
