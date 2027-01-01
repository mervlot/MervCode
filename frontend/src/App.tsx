import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home.js";
import "bootstrap-icons/font/bootstrap-icons.css";

function App() {
  return (
    <ThemeProvider>
      <Home />
    </ThemeProvider>
  );
}

export default App;
