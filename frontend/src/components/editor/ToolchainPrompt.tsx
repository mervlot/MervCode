import { useState, useEffect } from "react";
import {
  InstallTools,
  CheckLanguageTools,
} from "../../../wailsjs/go/main/App";
import { EventsOn } from "../../../wailsjs/runtime/runtime";

interface ToolchainPromptProps {
  language: string;
  onResolved: () => void;
  onDismiss: () => void;
}

interface ToolchainState {
  missingType: "language" | "tools" | null;
  installCommand?: string;
  missingTools?: string[];
}

export default function ToolchainPrompt({
  language,
  onResolved,
  onDismiss,
}: ToolchainPromptProps) {
  const [state, setState] = useState<ToolchainState>({ missingType: null });
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    CheckLanguageTools(language)
      .then((status) => {
        if (!status.languageInstalled) {
          setState({
            missingType: "language",
            installCommand: status.installCommand,
          });
        } else if (!status.toolsInstalled) {
          setState({
            missingType: "tools",
            missingTools: status.missingTools,
          });
        } else {
          onResolved();
        }
      })
      .catch(() => {
        setState({ missingType: "language" });
      });
  }, [language]);

  useEffect(() => {
    const unsub = EventsOn(
      "toolchain:installProgress",
      (data: { tool: string; status: string; message: string }) => {
        setProgress(data.message);
      },
    );
    return () => {
      unsub();
    };
  }, []);

  const handleInstall = async () => {
    setInstalling(true);
    setError("");

    try {
      await InstallTools(language);
      onResolved();
    } catch (err: any) {
      setError(err.message || "Installation failed");
    } finally {
      setInstalling(false);
    }
  };

  if (!state.missingType) return null;

  return (
    <div className='fixed inset-0 bg-black/50 flex items-center justify-center z-50'>
      <div className='bg-surface border border-subtle-strong rounded-lg p-6 max-w-md w-full mx-4 shadow-app'>
        <h3 className='text-xl font-semibold mb-4 text-primary'>
          {state.missingType === "language"
            ? `${language} Runtime Required`
            : "Install Missing Tools"}
        </h3>

        {state.missingType === "language" ? (
          <div className='space-y-3'>
            <p className='text-secondary'>
              To work with {language} files, you need to install the {language}{" "}
              runtime first.
            </p>
            <div className='bg-surface-2 border border-subtle p-3 rounded text-sm'>
              <p className='text-tertiary mb-1'>Install command:</p>
              <code className='text-success break-all'>
                {state.installCommand}
              </code>
            </div>
            <p className='text-sm text-tertiary'>
              Install {language}, restart MervCode, then try again.
            </p>
          </div>
        ) : (
          <div className='space-y-3'>
            <p className='text-secondary'>
              The following tools are required for {language} support:
            </p>
            <ul className='bg-surface-2 border border-subtle p-3 rounded space-y-1'>
              {state.missingTools?.map((tool) => (
                <li key={tool} className='text-warning'>
                  • {tool}
                </li>
              ))}
            </ul>
            <p className='text-sm text-tertiary'>
              MervCode can install these tools automatically.
            </p>
          </div>
        )}

        {progress && (
          <div className='mt-3 p-2 bg-surface-2 border border-subtle rounded text-sm text-secondary'>
            {progress}
          </div>
        )}

        {error && (
          <div className='mt-3 p-2 bg-danger-soft border border-danger/30 rounded text-sm text-danger whitespace-pre-wrap'>
            {error}
          </div>
        )}

        <div className='flex gap-3 mt-6'>
          {state.missingType === "tools" && (
            <button
              onClick={handleInstall}
              disabled={installing}
              className='flex-1 bg-accent hover:bg-accent-strong disabled:opacity-50 disabled:cursor-not-allowed text-white px-4 py-2 rounded font-medium transition'
            >
              {installing ? "Installing..." : "Install Tools"}
            </button>
          )}
          <button
            onClick={onDismiss}
            disabled={installing}
            className='flex-1 bg-surface-2 hover:bg-hover border border-subtle-strong disabled:cursor-not-allowed text-secondary hover:text-primary px-4 py-2 rounded font-medium transition'
          >
            {state.missingType === "language" ? "Close" : "Skip"}
          </button>
        </div>
      </div>
    </div>
  );
}
