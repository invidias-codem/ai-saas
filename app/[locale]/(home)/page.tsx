import { WeaverHome } from "@/components/marketing/weaver-home/WeaverHome";
import { InstallEntry } from "@/components/install/install-provider";
import "./home.css";
import "./weaver-home.css";

export default function HomePage() {
  return (
    <>
      <WeaverHome />
      <InstallEntry />
    </>
  );
}