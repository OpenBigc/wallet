import React from 'react';
import { ChevronRight } from 'lucide-react';
import { requestUpdateCheck } from '../../services/appUpdate';

const UpdateSettings: React.FC = () => (
  <button type="button" onClick={requestUpdateCheck} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left">
    <span className="text-sm font-semibold text-primary">检查更新</span>
    <ChevronRight className="h-4 w-4 text-secondary" />
  </button>
);

export default UpdateSettings;
