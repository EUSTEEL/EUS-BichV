import React from 'react';
import { RectFlangeParamFields } from '../../core/components/RectFlangeParamFields';
import type { BichVParams, FlangeParamFormProps } from '../../core/types';

export const BichVTuyChonParamForm: React.FC<FlangeParamFormProps<BichVParams>> = ({
  params,
  computed,
  onChange,
}) => {
  return (
    <RectFlangeParamFields
      variant="v-custom"
      params={params}
      computed={computed}
      onChange={onChange}
    />
  );
};
