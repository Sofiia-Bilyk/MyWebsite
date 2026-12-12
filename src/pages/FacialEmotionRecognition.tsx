import { useEffect } from "react";

export default function FacialEmotionRecognition() {
  useEffect(() => {
    const previous = document.title;
    document.title = "Facial Emotion Recognition · Sofiia Bilyk";
    return () => { document.title = previous; };
  }, []);
  return (
    <iframe
      src="/facial-emotion/app.html"
      title="Facial expression recognition camera demo"
      allow="camera"
      style={{ position: "fixed", inset: 0, display: "block", width: "100%", height: "100dvh", border: 0, background: "#f4f7fb" }}
    />
  );
}
