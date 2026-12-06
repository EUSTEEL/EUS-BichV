import React from 'react';
import { RectFlangeParamFields } from '../../core/components/RectFlangeParamFields';
import type { BichVParams, FlangeParamFormProps } from '../../core/types';

export const BichV8ParamForm: React.FC<FlangeParamFormProps<BichVParams>> = ({
  params,
  computed,
  onChange,
}) => {
  return (
    <RectFlangeParamFields
      variant="v8"
      params={params}
      computed={computed}
      onChange={(next) => onChange({ ...next, wingA: 30, wingB: 80, ductType: 'normal' })}
    />
  );
};
